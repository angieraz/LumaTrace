#!/usr/bin/env python3
"""
LumaTrace research toolkit (Chapter 4) — isolated from the production app.

Generates controlled degradations, matches restored PNG exports against
references, and reports PSNR / SSIM. Does not restore images and does not
call LumaTrace, OpenCV.js, ONNX, or any network service.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import numpy as np
from PIL import Image

TOOL_VERSION = "1.0.0"
UNKNOWN = "unknown"
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
PNG_EXTS = {".png"}

# Pillow ≥10 uses Image.Resampling; older builds keep Image.BICUBIC.
_RES = getattr(Image, "Resampling", Image)
RESAMPLE_BICUBIC = _RES.BICUBIC
RESAMPLE_NEAREST = _RES.NEAREST
RESAMPLE_BOX = getattr(_RES, "BOX", _RES.BICUBIC)

# Wang et al. 2004 SSIM (IEEE TIP): 11×11 Gaussian, σ=1.5, K1=0.01, K2=0.03.
SSIM_WIN = 11
SSIM_SIGMA = 1.5
SSIM_K1 = 0.01
SSIM_K2 = 0.03

# Production quality-metrics.js / metric-utils.js (ITU-R BT.601, Peli RMS, Immerkaer 1996).
LUMA_BT601_R = 0.299
LUMA_BT601_G = 0.587
LUMA_BT601_B = 0.114
CLIP_NEAR_BLACK_MAX = 5.0
CLIP_NEAR_WHITE_MIN = 250.0
PERCENTILE_LOW = 5.0
PERCENTILE_HIGH = 95.0
IMMERKAER_SCALE = math.sqrt(math.pi / 2.0) / 6.0
IMMERKAER_KERNEL = np.array([[1.0, -2.0, 1.0], [-2.0, 4.0, -2.0], [1.0, -2.0, 1.0]], dtype=np.float64)

TAG_RE = re.compile(
    r"^(?P<base>.+)__(?P<tag>"
    r"dark\d+|noise_g\d+|noise_sp\d+|motion\d+|defocus\d+|soft[\d_]+|lr\d+"
    r")(?:__(?P<extra>.+))?$",
    re.IGNORECASE,
)

DEFAULT_DARK = (30, 50)
DEFAULT_NOISE_G = (10, 15, 25)
DEFAULT_NOISE_SP = (1, 2, 5)
DEFAULT_MOTION = (15, 25)
DEFAULT_DEFOCUS = (3, 5)
DEFAULT_SOFT = (1.5, 2.5)
DEFAULT_LR = (2, 4)
DEFAULT_MOTION_ANGLE = 0.0
ALL_TYPES = ("dark", "noise_g", "noise_sp", "motion", "defocus", "soft", "lr")

# LumaTrace production constraints (read from core; documented for experiment design).
LUMATRACE_PNG_JPEG_WEBP = ("png", "jpeg", "webp")
LUMATRACE_AI_UPSCALE_MAX_PIXELS = 1024 * 1024
LUMATRACE_AI_UPSCALE_MAX_SIDE = 2048
LUMATRACE_AI_DEBLUR_MAX_SIDE = 1024
LUMATRACE_AI_DEBLUR_MAX_PIXELS = 1024 * 1024


# ---------------------------------------------------------------------------
# I/O
# ---------------------------------------------------------------------------

def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def list_images(directory: Path, png_only: bool = False) -> list[Path]:
    if not directory.is_dir():
        raise FileNotFoundError(f"Directory not found: {directory}")
    exts = PNG_EXTS if png_only else IMAGE_EXTS
    files = [p for p in sorted(directory.iterdir()) if p.is_file() and p.suffix.lower() in exts]
    return files


def load_image(path: Path) -> tuple[np.ndarray, str, Image.Image]:
    """Load an image. Returns (array HxW or HxWxC uint8, mode, PIL image)."""
    im = Image.open(path)
    im.load()
    mode = im.mode
    if mode == "P":
        im = im.convert("RGBA")
        mode = "RGBA"
    arr = np.array(im)
    return arr, mode, im


def save_png(path: Path, arr: np.ndarray, mode: str | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if arr.ndim == 2:
        Image.fromarray(arr, mode="L").save(path, format="PNG")
        return
    if arr.shape[2] == 4:
        Image.fromarray(arr, mode="RGBA").save(path, format="PNG")
        return
    Image.fromarray(arr, mode="RGB").save(path, format="PNG")


def rgb_view(arr: np.ndarray) -> np.ndarray:
    """Return luminance or RGB planes used for photometry (drop alpha)."""
    if arr.ndim == 2:
        return arr
    if arr.shape[2] == 4:
        return arr[:, :, :3]
    return arr


def split_alpha(arr: np.ndarray) -> tuple[np.ndarray, np.ndarray | None]:
    if arr.ndim == 2:
        return arr, None
    if arr.shape[2] == 4:
        return arr[:, :, :3], arr[:, :, 3]
    return arr, None


def merge_alpha(rgb: np.ndarray, alpha: np.ndarray | None) -> np.ndarray:
    if alpha is None:
        return np.clip(np.rint(rgb), 0, 255).astype(np.uint8)
    out = np.concatenate(
        [np.clip(np.rint(rgb), 0, 255).astype(np.uint8), alpha[:, :, None]],
        axis=2,
    )
    return out


def crop_is_eligible(width: int, height: int, size: int) -> bool:
    """Center crop requires both sides strictly larger than the crop size (no upscale)."""
    return int(width) > int(size) and int(height) > int(size)


def center_crop(arr: np.ndarray, size: int) -> np.ndarray:
    if size < 1:
        raise ValueError("crop size must be a positive integer")
    h, w = arr.shape[:2]
    if not crop_is_eligible(w, h, size):
        raise ValueError(f"Cannot crop {size}×{size} from {w}×{h} without upscaling")
    y0 = (h - size) // 2
    x0 = (w - size) // 2
    return arr[y0 : y0 + size, x0 : x0 + size]


def child_rng(seed: int, *parts: Any) -> np.random.Generator:
    material = f"{int(seed)}|" + "|".join(str(p) for p in parts)
    digest = hashlib.sha256(material.encode("utf-8")).digest()
    derived = int.from_bytes(digest[:8], "little") % (2**32)
    return np.random.default_rng(derived)


def parse_float_list(text: str | None, default: Iterable[float]) -> list[float]:
    if text is None or str(text).strip() == "":
        return [float(x) for x in default]
    return [float(x.strip()) for x in str(text).split(",") if x.strip() != ""]


def parse_int_list(text: str | None, default: Iterable[int]) -> list[int]:
    if text is None or str(text).strip() == "":
        return [int(x) for x in default]
    return [int(float(x.strip())) for x in str(text).split(",") if x.strip() != ""]


# ---------------------------------------------------------------------------
# Convolution / kernels
# ---------------------------------------------------------------------------

def convolve_channel(channel: np.ndarray, kernel: np.ndarray) -> np.ndarray:
    kh, kw = kernel.shape
    py, px = kh // 2, kw // 2
    padded = np.pad(channel.astype(np.float64), ((py, py), (px, px)), mode="reflect")
    windows = np.lib.stride_tricks.sliding_window_view(padded, kernel.shape)
    return np.einsum("ijkl,kl->ij", windows, kernel)


def convolve_image(rgb: np.ndarray, kernel: np.ndarray) -> np.ndarray:
    if rgb.ndim == 2:
        return convolve_channel(rgb, kernel)
    planes = [convolve_channel(rgb[:, :, c], kernel) for c in range(rgb.shape[2])]
    return np.stack(planes, axis=2)


def gaussian_kernel(sigma: float) -> np.ndarray:
    if sigma <= 0:
        raise ValueError("Gaussian sigma must be > 0")
    radius = max(1, int(math.ceil(3.0 * sigma)))
    size = 2 * radius + 1
    x = np.arange(size, dtype=np.float64) - radius
    g = np.exp(-(x * x) / (2.0 * sigma * sigma))
    g /= g.sum()
    k = np.outer(g, g)
    k /= k.sum()
    return k


def disk_kernel(radius: int) -> np.ndarray:
    r = int(radius)
    if r < 1:
        raise ValueError("defocus radius must be ≥ 1")
    yy, xx = np.ogrid[-r : r + 1, -r : r + 1]
    k = ((xx * xx + yy * yy) <= r * r).astype(np.float64)
    s = k.sum()
    if s <= 0:
        raise ValueError("empty disk kernel")
    return k / s


def motion_kernel(length: int, angle_deg: float) -> np.ndarray:
    L = int(length)
    if L < 1:
        raise ValueError("motion length must be ≥ 1")
    k = np.zeros((L, L), dtype=np.float64)
    center = (L - 1) / 2.0
    ang = math.radians(float(angle_deg))
    dx, dy = math.cos(ang), math.sin(ang)
    for i in range(L):
        t = i - center
        x = center + t * dx
        y = center + t * dy
        x0, y0 = int(math.floor(x)), int(math.floor(y))
        wx, wy = x - x0, y - y0
        for oy, woy in ((0, 1.0 - wy), (1, wy)):
            for ox, wox in ((0, 1.0 - wx), (1, wx)):
                yy, xx = y0 + oy, x0 + ox
                if 0 <= yy < L and 0 <= xx < L:
                    k[yy, xx] += woy * wox
    s = k.sum()
    if s <= 0:
        k[L // 2, L // 2] = 1.0
        s = 1.0
    return k / s


# ---------------------------------------------------------------------------
# Degradations (RGB float64 in 0..255, alpha unchanged by caller)
# ---------------------------------------------------------------------------

def degrade_brightness(rgb: np.ndarray, percent_darker: float) -> np.ndarray:
    """Multiplicative darkening: percent_darker=30 → ×0.70. RGB/L only."""
    scale = 1.0 - (float(percent_darker) / 100.0)
    if scale < 0:
        raise ValueError("percent_darker cannot exceed 100")
    return np.clip(rgb.astype(np.float64) * scale, 0, 255)


def degrade_gaussian_noise(rgb: np.ndarray, sigma: float, rng: np.random.Generator) -> np.ndarray:
    noise = rng.normal(0.0, float(sigma), size=rgb.shape)
    return np.clip(rgb.astype(np.float64) + noise, 0, 255)


def degrade_salt_pepper(rgb: np.ndarray, density_pct: float, rng: np.random.Generator) -> np.ndarray:
    """Per-pixel (all RGB channels together). density_pct is 1,2,5 → 1%/2%/5% of pixels."""
    p = float(density_pct) / 100.0
    if p < 0 or p > 1:
        raise ValueError("salt-and-pepper density must be in 0..100 percent")
    out = rgb.astype(np.float64).copy()
    h, w = out.shape[:2]
    flags = rng.random((h, w))
    salt = flags < (p / 2.0)
    pepper = (flags >= (p / 2.0)) & (flags < p)
    if out.ndim == 2:
        out[salt] = 255
        out[pepper] = 0
    else:
        out[salt] = 255
        out[pepper] = 0
    return out


def degrade_motion(rgb: np.ndarray, length: int, angle_deg: float) -> np.ndarray:
    return np.clip(convolve_image(rgb, motion_kernel(length, angle_deg)), 0, 255)


def degrade_defocus(rgb: np.ndarray, radius: int) -> np.ndarray:
    return np.clip(convolve_image(rgb, disk_kernel(radius)), 0, 255)


def degrade_gaussian_blur(rgb: np.ndarray, sigma: float) -> np.ndarray:
    return np.clip(convolve_image(rgb, gaussian_kernel(sigma)), 0, 255)


def degrade_downscale(rgb: np.ndarray, factor: int, alpha: np.ndarray | None) -> tuple[np.ndarray, np.ndarray | None]:
    if factor < 2:
        raise ValueError("downscale factor must be ≥ 2")
    h, w = rgb.shape[:2]
    nw, nh = w // factor, h // factor
    if nw < 1 or nh < 1:
        raise ValueError(f"image {w}×{h} is too small to downscale by {factor}")
    rgb_u8 = np.clip(np.rint(rgb), 0, 255).astype(np.uint8)
    im = Image.fromarray(rgb_u8, mode="L" if rgb_u8.ndim == 2 else "RGB")
    small = im.resize((nw, nh), resample=RESAMPLE_BICUBIC)
    out = np.array(small)
    a_small = None
    if alpha is not None:
        a_im = Image.fromarray(alpha, mode="L").resize((nw, nh), resample=RESAMPLE_BICUBIC)
        a_small = np.array(a_im)
    return out.astype(np.float64), a_small


def apply_to_frame(arr: np.ndarray, fn) -> np.ndarray:
    rgb, alpha = split_alpha(arr)
    out = fn(rgb.astype(np.float64))
    return merge_alpha(out, alpha)


# ---------------------------------------------------------------------------
# PSNR / SSIM (uint8 arrays; RGB or grayscale; alpha ignored)
# ---------------------------------------------------------------------------

def psnr_db(ref: np.ndarray, test: np.ndarray, data_range: float = 255.0) -> float:
    a = rgb_view(ref).astype(np.float64)
    b = rgb_view(test).astype(np.float64)
    if a.shape != b.shape:
        raise ValueError(f"PSNR shape mismatch: {a.shape} vs {b.shape}")
    mse = float(np.mean((a - b) ** 2))
    if mse <= 0.0:
        return float("inf")
    return 10.0 * math.log10((data_range * data_range) / mse)


def _ssim_channel(x: np.ndarray, y: np.ndarray, data_range: float) -> float:
    """Mean SSIM map, Wang 2004, reflect padding, population covariance."""
    x = x.astype(np.float64)
    y = y.astype(np.float64)
    k = gaussian_kernel(SSIM_SIGMA)
    # gaussian_kernel uses radius ceil(3σ)=5 → 11×11 for σ=1.5, as specified.
    if k.shape[0] != SSIM_WIN:
        # Force exact 11×11 if rounding differs.
        radius = SSIM_WIN // 2
        t = np.arange(SSIM_WIN, dtype=np.float64) - radius
        g = np.exp(-(t * t) / (2.0 * SSIM_SIGMA * SSIM_SIGMA))
        g /= g.sum()
        k = np.outer(g, g)
        k /= k.sum()
    mu_x = convolve_channel(x, k)
    mu_y = convolve_channel(y, k)
    mu_x2 = mu_x * mu_x
    mu_y2 = mu_y * mu_y
    mu_xy = mu_x * mu_y
    sigma_x2 = convolve_channel(x * x, k) - mu_x2
    sigma_y2 = convolve_channel(y * y, k) - mu_y2
    sigma_xy = convolve_channel(x * y, k) - mu_xy
    c1 = (SSIM_K1 * data_range) ** 2
    c2 = (SSIM_K2 * data_range) ** 2
    num = (2.0 * mu_xy + c1) * (2.0 * sigma_xy + c2)
    den = (mu_x2 + mu_y2 + c1) * (sigma_x2 + sigma_y2 + c2)
    ssim_map = num / den
    return float(np.mean(ssim_map))


def ssim_index(ref: np.ndarray, test: np.ndarray, data_range: float = 255.0) -> float:
    a = rgb_view(ref)
    b = rgb_view(test)
    if a.shape != b.shape:
        raise ValueError(f"SSIM shape mismatch: {a.shape} vs {b.shape}")
    if a.ndim == 2:
        return _ssim_channel(a, b, data_range)
    vals = [_ssim_channel(a[:, :, c], b[:, :, c], data_range) for c in range(a.shape[2])]
    return float(np.mean(vals))


def rec601_luma(arr: np.ndarray) -> np.ndarray:
    """ITU-R BT.601 luma on RGB or grayscale. Alpha is ignored."""
    view = rgb_view(arr).astype(np.float64)
    if view.ndim == 2:
        return view
    return LUMA_BT601_R * view[:, :, 0] + LUMA_BT601_G * view[:, :, 1] + LUMA_BT601_B * view[:, :, 2]


def opaque_mask(arr: np.ndarray) -> np.ndarray:
    """True where production quality-metrics includes the pixel (alpha !== 0)."""
    if arr.ndim == 3 and arr.shape[2] == 4:
        return arr[:, :, 3] != 0
    h, w = arr.shape[:2]
    return np.ones((h, w), dtype=bool)


def rms_contrast(arr: np.ndarray) -> float | None:
    """Peli (1990) RMS contrast: population std(Y)/255 on opaque pixels."""
    y = rec601_luma(arr)
    mask = opaque_mask(arr)
    if not np.any(mask):
        return None
    vals = y[mask]
    mean = float(vals.mean())
    var = max(0.0, float(np.mean(vals * vals) - mean * mean))
    return math.sqrt(var) / 255.0


def immerkaer_sigma(arr: np.ndarray) -> float | None:
    """Immerkaer (1996) Laplacian Gaussian-σ estimate on BT.601 luma.

    Matches production: kernel [[1,-2,1],[-2,4,-2],[1,-2,1]],
    scale sqrt(π/2)/6, mean |response| over interior 3×3 fully opaque neighborhoods.
    """
    y = rec601_luma(arr)
    mask = opaque_mask(arr)
    h, w = y.shape
    if h < 3 or w < 3:
        return None
    interior = (
        mask[0 : h - 2, 0 : w - 2]
        & mask[0 : h - 2, 1 : w - 1]
        & mask[0 : h - 2, 2:w]
        & mask[1 : h - 1, 0 : w - 2]
        & mask[1 : h - 1, 1 : w - 1]
        & mask[1 : h - 1, 2:w]
        & mask[2:h, 0 : w - 2]
        & mask[2:h, 1 : w - 1]
        & mask[2:h, 2:w]
    )
    if not np.any(interior):
        return None
    k = IMMERKAER_KERNEL
    conv = (
        k[0, 0] * y[0 : h - 2, 0 : w - 2]
        + k[0, 1] * y[0 : h - 2, 1 : w - 1]
        + k[0, 2] * y[0 : h - 2, 2:w]
        + k[1, 0] * y[1 : h - 1, 0 : w - 2]
        + k[1, 1] * y[1 : h - 1, 1 : w - 1]
        + k[1, 2] * y[1 : h - 1, 2:w]
        + k[2, 0] * y[2:h, 0 : w - 2]
        + k[2, 1] * y[2:h, 1 : w - 1]
        + k[2, 2] * y[2:h, 2:w]
    )
    return float(IMMERKAER_SCALE * np.mean(np.abs(conv[interior])))


def _interior_opaque(mask: np.ndarray) -> np.ndarray | None:
    h, w = mask.shape
    if h < 3 or w < 3:
        return None
    interior = (
        mask[0 : h - 2, 0 : w - 2]
        & mask[0 : h - 2, 1 : w - 1]
        & mask[0 : h - 2, 2:w]
        & mask[1 : h - 1, 0 : w - 2]
        & mask[1 : h - 1, 1 : w - 1]
        & mask[1 : h - 1, 2:w]
        & mask[2:h, 0 : w - 2]
        & mask[2:h, 1 : w - 1]
        & mask[2:h, 2:w]
    )
    return interior if np.any(interior) else None


def tenengrad_energy(arr: np.ndarray) -> float | None:
    """Mean Tenengrad (Gx²+Gy²) on BT.601 luma over 3×3 opaque neighborhoods.

    Matches production quality-metrics.js (3×3 Sobel, not a perceptual score).
    """
    y = rec601_luma(arr)
    interior = _interior_opaque(opaque_mask(arr))
    if interior is None:
        return None
    h, w = y.shape
    a = y[0 : h - 2, 0 : w - 2]
    b = y[0 : h - 2, 1 : w - 1]
    c = y[0 : h - 2, 2:w]
    d = y[1 : h - 1, 0 : w - 2]
    f = y[1 : h - 1, 2:w]
    g = y[2:h, 0 : w - 2]
    hh = y[2:h, 1 : w - 1]
    i = y[2:h, 2:w]
    gx = -a + c - 2.0 * d + 2.0 * f - g + i
    gy = -a - 2.0 * b - c + g + 2.0 * hh + i
    energy = gx * gx + gy * gy
    return float(np.mean(energy[interior]))


def percentile_from_histogram(hist: np.ndarray, count: int, p: float) -> int | None:
    """Inverse-CDF percentile from a 256-bin 8-bit histogram.

    Matches production metric-utils.js: rank = floor(p/100 * (count-1)), then the
    smallest bin whose cumulative count exceeds that rank.
    """
    if count <= 0 or not math.isfinite(p):
        return None
    if p <= 0:
        for i in range(256):
            if hist[i]:
                return int(i)
        return None
    if p >= 100:
        for i in range(255, -1, -1):
            if hist[i]:
                return int(i)
        return None
    rank = math.floor((p / 100.0) * (count - 1))
    acc = 0
    for i in range(256):
        acc += int(hist[i])
        if acc > rank:
            return int(i)
    for i in range(255, -1, -1):
        if hist[i]:
            return int(i)
    return None


def luma_histogram(arr: np.ndarray) -> tuple[np.ndarray, int]:
    """256-bin BT.601 luma histogram on opaque pixels (JS Math.round binning)."""
    y = rec601_luma(arr)
    mask = opaque_mask(arr)
    if not np.any(mask):
        return np.zeros(256, dtype=np.int64), 0
    vals = np.clip(y[mask], 0.0, 255.0)
    bins = np.where(vals <= 0, 0, np.where(vals >= 255, 255, np.floor(vals + 0.5))).astype(np.int64)
    hist = np.bincount(bins, minlength=256).astype(np.int64)
    return hist, int(hist.sum())


def luma_percentiles(
    arr: np.ndarray, low: float = PERCENTILE_LOW, high: float = PERCENTILE_HIGH
) -> dict[str, int | None]:
    """Robust luma range p5–p95 on opaque pixels (same rank rule as production)."""
    hist, count = luma_histogram(arr)
    p_low = percentile_from_histogram(hist, count, low)
    p_high = percentile_from_histogram(hist, count, high)
    span = None if p_low is None or p_high is None else int(p_high - p_low)
    return {"p5": p_low, "p95": p_high, "p5_p95_span": span}


def clipping_stats(arr: np.ndarray) -> dict[str, float | int | None]:
    """Near-black Y≤5 and near-white Y≥250 on opaque BT.601 luma (same as production)."""
    y = rec601_luma(arr)
    mask = opaque_mask(arr)
    n = int(np.count_nonzero(mask))
    if n <= 0:
        return {
            "opaque_count": 0,
            "near_black_count": 0,
            "near_white_count": 0,
            "near_black_pct": None,
            "near_white_pct": None,
        }
    vals = y[mask]
    black = int(np.count_nonzero(vals <= CLIP_NEAR_BLACK_MAX))
    white = int(np.count_nonzero(vals >= CLIP_NEAR_WHITE_MIN))
    return {
        "opaque_count": n,
        "near_black_count": black,
        "near_white_count": white,
        "near_black_pct": 100.0 * black / n,
        "near_white_pct": 100.0 * white / n,
    }


def photometric_metrics(arr: np.ndarray) -> dict[str, Any]:
    clip = clipping_stats(arr)
    percentiles = luma_percentiles(arr)
    return {
        "rms_contrast": rms_contrast(arr),
        "immerkaer_sigma": immerkaer_sigma(arr),
        "tenengrad": tenengrad_energy(arr),
        **percentiles,
        **clip,
    }


# ---------------------------------------------------------------------------
# Filename matching
# ---------------------------------------------------------------------------

def parse_restored_name(path: Path) -> dict[str, str]:
    stem = path.stem
    m = TAG_RE.match(stem)
    if m:
        return {
            "base": m.group("base"),
            "tag": m.group("tag").lower(),
            "extra": (m.group("extra") or ""),
            "stem": stem,
        }
    return {"base": stem, "tag": "", "extra": "", "stem": stem}


def find_reference(restored: Path, ref_dir: Path, ref_suffix: str = "") -> Path | None:
    """
    Tagged restored files (img01__dark30.png) map to the clean reference
    img01.png, not to a same-named file in a mixed degrade folder.
    --ref-suffix __hr: img01__lr4.png → img01__hr.png (then img01.png).
    Untagged names may match exactly.
    """
    info = parse_restored_name(restored)
    suffix = ref_suffix or ""
    candidates: list[Path] = []
    if suffix:
        candidates.append(ref_dir / f"{info['base']}{suffix}{restored.suffix}")
        candidates.append(ref_dir / f"{info['stem']}{suffix}{restored.suffix}")
    if info["tag"]:
        candidates.append(ref_dir / f"{info['base']}{restored.suffix}")
    else:
        candidates.append(ref_dir / restored.name)
        candidates.append(ref_dir / f"{info['base']}{restored.suffix}")
    seen: set[str] = set()
    for c in candidates:
        key = str(c.resolve()) if c.exists() else str(c)
        if key in seen:
            continue
        seen.add(key)
        if c.is_file():
            return c
    return None


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------

def cmd_degrade(args: argparse.Namespace) -> int:
    src_dir = Path(args.src)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    seed = int(args.seed)
    types = tuple(ALL_TYPES) if args.types.strip().lower() in {"all", "*"} else tuple(
        t.strip() for t in args.types.split(",") if t.strip()
    )
    for t in types:
        if t not in ALL_TYPES:
            raise ValueError(f"Unknown degradation type {t!r}. Choose from: {', '.join(ALL_TYPES)}")

    sources_path = Path(args.sources_manifest) if args.sources_manifest else None
    sources_index: dict[str, dict[str, Any]] = {}
    if sources_path and sources_path.is_file():
        payload = json.loads(sources_path.read_text(encoding="utf-8"))
        for row in payload.get("images", payload if isinstance(payload, list) else []):
            name = row.get("filename") or row.get("name")
            if name:
                sources_index[Path(name).name] = row

    files = list_images(src_dir)
    if not files:
        raise FileNotFoundError(f"No images in {src_dir}")

    darks = parse_int_list(args.dark, DEFAULT_DARK)
    noise_gs = parse_float_list(args.noise_g, DEFAULT_NOISE_G)
    noise_sps = parse_float_list(args.noise_sp, DEFAULT_NOISE_SP)
    motions = parse_int_list(args.motion, DEFAULT_MOTION)
    defocuses = parse_int_list(args.defocus, DEFAULT_DEFOCUS)
    softs = parse_float_list(args.soft, DEFAULT_SOFT)
    lrs = parse_int_list(args.lr, DEFAULT_LR)
    angle = float(args.motion_angle)

    jobs: list[dict[str, Any]] = []
    if "dark" in types:
        for p in darks:
            tag = f"dark{int(p)}"
            jobs.append({"tag": tag, "type": "brightness", "params": {"percent_darker": int(p)}})
    if "noise_g" in types:
        for s in noise_gs:
            tag = f"noise_g{int(s) if float(s).is_integer() else str(s).replace('.', '_')}"
            jobs.append({"tag": tag, "type": "gaussian_noise", "params": {"sigma": float(s)}})
    if "noise_sp" in types:
        for d in noise_sps:
            tag = f"noise_sp{int(d) if float(d).is_integer() else str(d).replace('.', '_')}"
            jobs.append({"tag": tag, "type": "salt_pepper", "params": {"density_percent": float(d)}})
    if "motion" in types:
        for L in motions:
            jobs.append(
                {
                    "tag": f"motion{int(L)}",
                    "type": "motion_blur",
                    "params": {"length_px": int(L), "angle_deg": angle},
                }
            )
    if "defocus" in types:
        for r in defocuses:
            jobs.append({"tag": f"defocus{int(r)}", "type": "defocus_blur", "params": {"radius_px": int(r)}})
    if "soft" in types:
        for s in softs:
            pretty = str(s).replace(".", "_")
            jobs.append({"tag": f"soft{pretty}", "type": "gaussian_blur", "params": {"sigma": float(s)}})
    if "lr" in types:
        for f in lrs:
            jobs.append(
                {
                    "tag": f"lr{int(f)}",
                    "type": "resolution",
                    "params": {"factor": int(f), "interpolation": "Pillow BICUBIC"},
                }
            )

    source_rows: list[dict[str, Any]] = []
    deg_rows: list[dict[str, Any]] = []
    skipped_rows: list[dict[str, Any]] = []
    failed_rows: list[dict[str, Any]] = []
    generated = 0
    n_processed = 0
    n_skipped = 0
    n_failed = 0
    crop_size = int(args.crop) if args.crop else None

    for src in files:
        try:
            arr, mode, _im = load_image(src)
        except Exception as exc:  # noqa: BLE001
            n_failed += 1
            failed_rows.append({"filename": src.name, "error": str(exc)})
            print(f"[FAIL] {src.name} — {exc}")
            continue

        orig_h, orig_w = int(arr.shape[0]), int(arr.shape[1])
        if crop_size is not None and not crop_is_eligible(orig_w, orig_h, crop_size):
            n_skipped += 1
            skipped_rows.append(
                {
                    "filename": src.name,
                    "width": orig_w,
                    "height": orig_h,
                    "reason": f"minimum required: larger than {crop_size}x{crop_size}",
                }
            )
            print(
                f"[SKIP] {src.name} — {orig_w}x{orig_h} "
                f"(minimum required: larger than {crop_size}x{crop_size})"
            )
            continue

        written: list[Path] = []
        try:
            if crop_size is not None:
                arr = center_crop(arr, crop_size)
            h, w = arr.shape[:2]
            ref_name = src.stem + ".png"
            ref_path = out_dir / ref_name
            save_png(ref_path, arr)
            written.append(ref_path)
            meta_src = sources_index.get(src.name, {})
            source_row: dict[str, Any] = {
                "filename": ref_name,
                "original_filename": src.name,
                "source_url": meta_src.get("source_url", UNKNOWN),
                "dataset_name": meta_src.get("dataset_name", UNKNOWN),
                "original_dimensions": {"width": orig_w, "height": orig_h},
                "color_mode": mode,
                "license": meta_src.get("license", UNKNOWN),
                "notes": meta_src.get("notes", UNKNOWN),
            }
            if crop_size is not None:
                source_row["cropped_dimensions"] = {"width": int(w), "height": int(h)}
            source_rows.append(source_row)
            rgb0, alpha0 = split_alpha(arr)
            for job in jobs:
                tag = job["tag"]
                out_name = f"{src.stem}__{tag}.png"
                out_path = out_dir / out_name
                params = dict(job["params"])
                kind = job["type"]
                if kind == "brightness":
                    out_arr = apply_to_frame(arr, lambda x, p=params["percent_darker"]: degrade_brightness(x, p))
                elif kind == "gaussian_noise":
                    rng = child_rng(seed, src.name, tag)
                    out_arr = apply_to_frame(
                        arr, lambda x, s=params["sigma"], r=rng: degrade_gaussian_noise(x, s, r)
                    )
                elif kind == "salt_pepper":
                    rng = child_rng(seed, src.name, tag)
                    out_arr = apply_to_frame(
                        arr, lambda x, d=params["density_percent"], r=rng: degrade_salt_pepper(x, d, r)
                    )
                elif kind == "motion_blur":
                    out_arr = apply_to_frame(
                        arr,
                        lambda x, L=params["length_px"], a=params["angle_deg"]: degrade_motion(x, L, a),
                    )
                elif kind == "defocus_blur":
                    out_arr = apply_to_frame(arr, lambda x, r=params["radius_px"]: degrade_defocus(x, r))
                elif kind == "gaussian_blur":
                    out_arr = apply_to_frame(arr, lambda x, s=params["sigma"]: degrade_gaussian_blur(x, s))
                elif kind == "resolution":
                    small_rgb, small_a = degrade_downscale(rgb0, int(params["factor"]), alpha0)
                    out_arr = merge_alpha(small_rgb, small_a)
                else:
                    raise ValueError(kind)
                save_png(out_path, out_arr)
                written.append(out_path)
                oh, ow = out_arr.shape[:2]
                generated += 1
                deg_rows.append(
                    {
                        "reference_filename": ref_name,
                        "output_filename": out_name,
                        "degradation_type": kind,
                        "tag": tag,
                        "parameters": params,
                        "random_seed": seed,
                        "generation_timestamp": utc_now(),
                        "output_dimensions": {"width": int(ow), "height": int(oh)},
                        "color_mode": "L" if out_arr.ndim == 2 else ("RGBA" if out_arr.ndim == 3 and out_arr.shape[2] == 4 else "RGB"),
                    }
                )
        except Exception as exc:  # noqa: BLE001
            for path in written:
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass
            if source_rows and source_rows[-1].get("original_filename") == src.name:
                source_rows.pop()
            deg_rows[:] = [row for row in deg_rows if row.get("reference_filename") != src.stem + ".png"]
            generated = len(deg_rows)
            n_failed += 1
            failed_rows.append({"filename": src.name, "error": str(exc)})
            print(f"[FAIL] {src.name} — {exc}")
            continue

        n_processed += 1
        if crop_size is not None:
            print(f"[OK] {src.name} — {orig_w}x{orig_h} → {crop_size}x{crop_size}")
        else:
            print(f"[OK] {src.name} — {orig_w}x{orig_h}")

    manifest = {
        "tool": "lumatrace_research_tools",
        "version": TOOL_VERSION,
        "command": "degrade",
        "seed": seed,
        "source_directory": str(src_dir.resolve()),
        "output_directory": str(out_dir.resolve()),
        "crop": crop_size,
        "types": list(types),
        "motion_angle_deg": angle,
        "interpolation_lr": "Pillow Image.BICUBIC (cubic convolution)",
        "color_space": "sRGB 8-bit as stored; degradations on RGB (or L); alpha copied (except downscale: bicubic alpha)",
        "brightness_model": "multiplicative: output = clip(rgb * (1 - percent_darker/100))",
        "gaussian_noise_units": "8-bit RGB, independent additive N(0, sigma) per channel, then clip 0..255",
        "salt_pepper_model": "per-pixel; probability density; half salt (255) half pepper (0) on all RGB channels",
        "timestamp": utc_now(),
        "source_images": source_rows,
        "degradations": deg_rows,
        "skipped_images": skipped_rows,
        "failed_images": failed_rows,
        "counts": {
            "processed": n_processed,
            "skipped": n_skipped,
            "failed": n_failed,
            "references": len(source_rows),
            "degraded": generated,
        },
        "lumatrace_notes": {
            "input_formats": list(LUMATRACE_PNG_JPEG_WEBP),
            "ai_upscale_max_input_pixels": LUMATRACE_AI_UPSCALE_MAX_PIXELS,
            "ai_upscale_max_side": LUMATRACE_AI_UPSCALE_MAX_SIDE,
            "ai_deblur_max_side": LUMATRACE_AI_DEBLUR_MAX_SIDE,
            "sr_lr4_tip": "For ×4 compare, crop so width and height are multiples of 4, otherwise bicubic/AI output may not match the HR grid.",
        },
    }
    man_dir = Path(args.manifest_dir)
    man_dir.mkdir(parents=True, exist_ok=True)
    man_path = man_dir / "degrade_manifest.json"
    man_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(source_rows)} references and {generated} degraded PNGs → {out_dir}")
    print(f"Manifest → {man_path}")
    print()
    print("Summary:")
    print(f"Processed: {n_processed}")
    print(f"Skipped: {n_skipped}")
    print(f"Failed: {n_failed}")
    return 0


def _pair_status(ref: Path | None, restored: Path, ref_dir: Path) -> tuple[str, Path | None]:
    if ref is None:
        return "missing_reference", None
    return "ok", ref


def cmd_compare(args: argparse.Namespace) -> int:
    ref_dir = Path(args.ref)
    rest_dir = Path(args.restored)
    out_csv = Path(args.out)
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    suffix = args.ref_suffix or ""
    restored_files = list_images(rest_dir, png_only=True)
    ref_files = {p.name: p for p in list_images(ref_dir, png_only=False)}

    rows: list[dict[str, Any]] = []
    restored_names = {p.name for p in restored_files}

    for rest in restored_files:
        info = parse_restored_name(rest)
        ref_path = find_reference(rest, ref_dir, suffix)
        status, ref_path = _pair_status(ref_path, rest, ref_dir)
        row: dict[str, Any] = {
            "restored_file": rest.name,
            "reference_file": ref_path.name if ref_path else "",
            "degradation": info["tag"] or UNKNOWN,
            "base": info["base"],
            "status": status,
            "width": "",
            "height": "",
            "channels": "",
            "psnr_db": "",
            "ssim": "",
            "mse": "",
            "message": "",
        }
        if status != "ok":
            row["message"] = f"No reference for {rest.name} in {ref_dir}"
            rows.append(row)
            continue
        try:
            r_arr, r_mode, _ = load_image(ref_path)
            t_arr, t_mode, _ = load_image(rest)
            r_rgb = rgb_view(r_arr)
            t_rgb = rgb_view(t_arr)
            if r_rgb.shape != t_rgb.shape:
                row["status"] = "incompatible_dimensions"
                row["message"] = (
                    f"Reference {r_rgb.shape} vs restored {t_rgb.shape}. "
                    "Refusing to resize. For AI Upscale, pass --ref-suffix __hr "
                    "and compare against the original high-resolution PNG."
                )
                rows.append(row)
                continue
            psnr = psnr_db(r_rgb, t_rgb)
            ssim = ssim_index(r_rgb, t_rgb)
            mse = float(np.mean((r_rgb.astype(np.float64) - t_rgb.astype(np.float64)) ** 2))
            row["width"] = int(t_rgb.shape[1])
            row["height"] = int(t_rgb.shape[0])
            row["channels"] = 1 if t_rgb.ndim == 2 else int(t_rgb.shape[2])
            row["psnr_db"] = "" if math.isinf(psnr) else f"{psnr:.6f}"
            row["psnr_db"] = "inf" if math.isinf(psnr) else f"{psnr:.6f}"
            row["ssim"] = f"{ssim:.6f}"
            row["mse"] = f"{mse:.6f}"
            row["message"] = "ok"
        except Exception as exc:  # noqa: BLE001 — record and continue
            row["status"] = "error"
            row["message"] = str(exc)
        rows.append(row)

    # Missing restored counterparts for reference files that look like bases.
    if args.report_missing_restored:
        for name, path in ref_files.items():
            if name in restored_names:
                continue
            if TAG_RE.match(Path(name).stem):
                continue
            rows.append(
                {
                    "restored_file": "",
                    "reference_file": name,
                    "degradation": UNKNOWN,
                    "base": Path(name).stem,
                    "status": "missing_restored",
                    "width": "",
                    "height": "",
                    "channels": "",
                    "psnr_db": "",
                    "ssim": "",
                    "mse": "",
                    "message": f"No restored PNG matching {name}",
                }
            )

    fieldnames = [
        "restored_file",
        "reference_file",
        "degradation",
        "base",
        "status",
        "width",
        "height",
        "channels",
        "psnr_db",
        "ssim",
        "mse",
        "message",
    ]
    with out_csv.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    ok_n = sum(1 for r in rows if r["status"] == "ok")
    print(f"Compared {ok_n} ok pair(s), {len(rows)} row(s) → {out_csv}")
    return 0


def _to_float(value: str) -> float | None:
    if value is None or value == "":
        return None
    if str(value).lower() in {"inf", "+inf", "infinity"}:
        return float("inf")
    try:
        return float(value)
    except ValueError:
        return None


def format_mean_std(values: list[float]) -> str:
    finite = [v for v in values if v is not None and not math.isinf(v) and not math.isnan(v)]
    n = len(finite)
    if n == 0:
        infs = [v for v in values if v is not None and math.isinf(v)]
        if infs and len(infs) == len([v for v in values if v is not None]):
            return f"inf ± 0 (n={len(infs)})"
        return f"n/a (n=0)"
    mean = float(np.mean(finite))
    std = float(np.std(finite, ddof=1)) if n > 1 else 0.0
    return f"{mean:.4f} ± {std:.4f} (n={n})"


def cmd_summary(args: argparse.Namespace) -> int:
    csv_path = Path(args.csv)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    group_col = args.group_by
    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        rows = list(reader)
        fieldnames = list(reader.fieldnames or [])
        if not fieldnames:
            raise ValueError("CSV has no header")
        numeric_candidates = [c for c in fieldnames if c not in {group_col, "status"}]
    if args.only_ok:
        rows = [r for r in rows if r.get("status", "ok") == "ok"]
    if group_col not in fieldnames:
        raise ValueError(f"Group column {group_col!r} is missing")

    metric_cols = []
    for col in numeric_candidates:
        if col in {"restored_file", "reference_file", "degradation", "base", "message", "width", "height", "channels"}:
            continue
        if any(_to_float(r.get(col, "")) is not None for r in rows):
            metric_cols.append(col)
    if args.metrics:
        wanted = [m.strip() for m in args.metrics.split(",") if m.strip()]
        metric_cols = [m for m in wanted if m in (rows[0].keys() if rows else wanted)]

    groups: dict[str, list[dict[str, str]]] = {}
    for r in rows:
        groups.setdefault(r.get(group_col, UNKNOWN) or UNKNOWN, []).append(r)

    out_rows = []
    for key in sorted(groups):
        chunk = groups[key]
        rec: dict[str, Any] = {group_col: key, "n": len(chunk)}
        for col in metric_cols:
            vals = [_to_float(r.get(col, "")) for r in chunk]
            vals_f = [v for v in vals if v is not None]
            rec[f"{col}_report"] = format_mean_std(vals_f)
            finite = [v for v in vals_f if not math.isinf(v) and not math.isnan(v)]
            rec[f"{col}_mean"] = f"{float(np.mean(finite)):.6f}" if finite else ""
            rec[f"{col}_std"] = (
                f"{float(np.std(finite, ddof=1)):.6f}" if len(finite) > 1 else ("0.000000" if finite else "")
            )
            rec[f"{col}_n"] = len(finite)
        out_rows.append(rec)

    fieldnames = [group_col, "n"]
    for col in metric_cols:
        fieldnames.extend([f"{col}_report", f"{col}_mean", f"{col}_std", f"{col}_n"])
    with out_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(out_rows)
    print(f"Summary groups={len(out_rows)} → {out_path}")
    print("Note: a higher PSNR/SSIM is not automatically better visual quality for every experiment.")
    return 0


def cmd_bicubic(args: argparse.Namespace) -> int:
    src_dir = Path(args.src)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    scale = int(args.scale)
    if scale < 2:
        raise ValueError("scale must be ≥ 2")
    pattern_tag = (args.tag or f"lr{scale}").lower()
    count = 0
    for src in list_images(src_dir, png_only=True):
        info = parse_restored_name(src)
        if args.all:
            pass
        elif info["tag"] != pattern_tag and not src.stem.endswith(f"__{pattern_tag}"):
            continue
        arr, mode, im = load_image(src)
        rgb, alpha = split_alpha(arr)
        h, w = rgb.shape[:2]
        out_w, out_h = w * scale, h * scale
        rgb_im = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode="L" if rgb.ndim == 2 else "RGB")
        up = rgb_im.resize((out_w, out_h), resample=RESAMPLE_BICUBIC)
        up_arr = np.array(up)
        a_up = None
        if alpha is not None:
            a_up = np.array(Image.fromarray(alpha, mode="L").resize((out_w, out_h), resample=RESAMPLE_BICUBIC))
        out_arr = merge_alpha(up_arr, a_up)
        # img01__lr4.png → img01__lr4__bicubic.png so compare can still parse the lr tag
        # and --ref-suffix can resolve the HR reference.
        out_name = f"{src.stem}__bicubic.png"
        save_png(out_dir / out_name, out_arr)
        count += 1
        print(f"{src.name} {w}×{h} → {out_name} {out_w}×{out_h}")
    print(f"Bicubic upscaled {count} file(s) ×{scale} with Pillow BICUBIC → {out_dir}")
    return 0


def _to_rgb_preview(arr: np.ndarray) -> np.ndarray:
    if arr.ndim == 2:
        return np.stack([arr, arr, arr], axis=2)
    if arr.shape[2] == 4:
        rgb = arr[:, :, :3].astype(np.float64)
        a = arr[:, :, 3:4].astype(np.float64) / 255.0
        bg = np.full_like(rgb, 255.0)
        return np.clip(rgb * a + bg * (1.0 - a), 0, 255).astype(np.uint8)
    return arr[:, :, :3]


def _resize_preview(arr: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    im = Image.fromarray(_to_rgb_preview(arr), mode="RGB")
    return np.array(im.resize(size, resample=RESAMPLE_NEAREST))


def cmd_visualize(args: argparse.Namespace) -> int:
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    ref_arr, _, _ = load_image(Path(args.ref))
    deg_arr, _, _ = load_image(Path(args.degraded))
    rest_arr, _, _ = load_image(Path(args.restored))
    # Display only: never rewrite the three sources. If sizes differ, nearest-neighbour
    # the smaller panels to the reference width/height and label the strip.
    rh, rw = ref_arr.shape[:2]
    panels = [
        ("reference", ref_arr),
        ("degraded", deg_arr),
        ("restored", rest_arr),
    ]
    preview = []
    notes = []
    for name, arr in panels:
        if arr.shape[:2] != (rh, rw):
            notes.append(f"{name} {arr.shape[1]}x{arr.shape[0]} preview-scaled to {rw}x{rh} (nearest); sources unchanged")
            preview.append(_resize_preview(arr, (rw, rh)))
        else:
            preview.append(_to_rgb_preview(arr))
    gap = np.full((rh, 8, 3), 32, dtype=np.uint8)
    strip = preview[0]
    for p in preview[1:]:
        strip = np.concatenate([strip, gap, p], axis=1)
    stem = Path(args.degraded).stem
    out_path = out_dir / f"{stem}__compare.png"
    save_png(out_path, strip)
    if args.crop_size:
        c = int(args.crop_size)
        mag = int(args.magnify)
        y0 = max(0, (rh - c) // 2)
        x0 = max(0, (rw - c) // 2)

        def crop_mag(panel: np.ndarray) -> np.ndarray:
            tile = panel[y0 : y0 + c, x0 : x0 + c]
            im = Image.fromarray(tile, mode="RGB")
            return np.array(im.resize((c * mag, c * mag), resample=RESAMPLE_NEAREST))

        mag_panels = [crop_mag(p) for p in preview]
        mh = mag_panels[0].shape[0]
        g2 = np.full((mh, 8, 3), 32, dtype=np.uint8)
        mag_strip = mag_panels[0]
        for p in mag_panels[1:]:
            mag_strip = np.concatenate([mag_strip, g2, p], axis=1)
        mag_path = out_dir / f"{stem}__compare_crop.png"
        save_png(mag_path, mag_strip)
        print(f"Crop strip → {mag_path}")
    print(f"Side-by-side → {out_path}")
    for n in notes:
        print("note:", n)
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="lumatrace_research_tools.py",
        description="Isolated LumaTrace Chapter 4 research toolkit (no restoration, no production UI).",
    )
    sub = p.add_subparsers(dest="command", required=True)

    d = sub.add_parser("degrade", help="Generate reference copies and synthetic degradations")
    d.add_argument("--src", required=True, help="Directory of original images")
    d.add_argument("--out", required=True, help="Output directory for PNG references + degraded files")
    d.add_argument(
        "--crop",
        type=int,
        default=None,
        help="Optional center crop (pixels, square). Images with width or height ≤ this size are skipped (no upscale).",
    )
    d.add_argument("--types", default="all", help="Comma list or 'all': dark,noise_g,noise_sp,motion,defocus,soft,lr")
    d.add_argument("--seed", type=int, default=42)
    d.add_argument("--dark", default=None, help="Percent darker, default 30,50")
    d.add_argument("--noise-g", dest="noise_g", default=None, help="Gaussian sigma list, default 10,15,25")
    d.add_argument("--noise-sp", dest="noise_sp", default=None, help="Salt-pepper density percent, default 1,2,5")
    d.add_argument("--motion", default=None, help="Motion kernel lengths, default 15,25")
    d.add_argument("--motion-angle", dest="motion_angle", type=float, default=DEFAULT_MOTION_ANGLE)
    d.add_argument("--defocus", default=None, help="Disk radii, default 3,5")
    d.add_argument("--soft", default=None, help="Gaussian-blur sigma, default 1.5,2.5")
    d.add_argument("--lr", default=None, help="Downscale factors, default 2,4")
    d.add_argument("--sources-manifest", default=None, help="Optional JSON with license/url per filename")
    d.add_argument("--manifest-dir", default=None, help="Where to write degrade_manifest.json")
    d.set_defaults(func=cmd_degrade)

    c = sub.add_parser("compare", help="PSNR/SSIM of restored PNGs vs references")
    c.add_argument("--ref", required=True, help="Reference directory")
    c.add_argument("--restored", required=True, help="Directory of LumaTrace PNG exports")
    c.add_argument("--out", required=True, help="Output CSV path")
    c.add_argument("--ref-suffix", default="", help="e.g. __hr for AI Upscale experiments")
    c.add_argument("--report-missing-restored", action="store_true")
    c.set_defaults(func=cmd_compare)

    s = sub.add_parser("summary", help="Mean ± std (n) grouped metrics")
    s.add_argument("--csv", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--group-by", default="degradation")
    s.add_argument("--metrics", default="psnr_db,ssim,mse")
    s.add_argument("--only-ok", action="store_true", default=True)
    s.add_argument("--include-failed", action="store_true")
    s.set_defaults(func=cmd_summary)

    b = sub.add_parser("bicubic", help="Bicubic upscale baseline for LR images")
    b.add_argument("--src", required=True)
    b.add_argument("--out", required=True)
    b.add_argument("--scale", type=int, default=4)
    b.add_argument("--tag", default=None, help="Filename tag to include, default lr{scale}")
    b.add_argument("--all", action="store_true", help="Upscale every PNG in --src")
    b.set_defaults(func=cmd_bicubic)

    v = sub.add_parser("visualize", help="Side-by-side comparison PNG (sources not modified)")
    v.add_argument("--ref", required=True)
    v.add_argument("--degraded", required=True)
    v.add_argument("--restored", required=True)
    v.add_argument("--out", required=True)
    v.add_argument("--crop-size", type=int, default=32)
    v.add_argument("--magnify", type=int, default=4)
    v.set_defaults(func=cmd_visualize)

    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "degrade" and args.manifest_dir is None:
        args.manifest_dir = str(Path(args.out).parent / "manifests")
    if args.command == "summary" and args.include_failed:
        args.only_ok = False
    try:
        return int(args.func(args) or 0)
    except Exception as exc:  # noqa: BLE001
        print(f"error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
