"""Stage 5.2C — prepare deterministic NAFNet quality benchmark dataset.

Writes under docs/research/nafnet-quality/:
  clean/, blurred/, real_inputs/, manifest.json

Synthetic scenes are generated procedurally (reproducible). Photo-sourced
entries use local Windows wallpapers with recorded blur kernels (have GT).
Real no-reference entries are copied as-is for visual-only evaluation.
"""
from __future__ import annotations

import json
import math
import shutil
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "research" / "nafnet-quality"
SIZE = 256
SEED = 20261208


def ensure_dirs() -> None:
    for name in ("clean", "blurred", "restored", "real_inputs", "real_restored", "meta"):
        (OUT / name).mkdir(parents=True, exist_ok=True)


def save_png(path: Path, rgb_u8: np.ndarray) -> None:
    Image.fromarray(rgb_u8, mode="RGB").save(path, format="PNG", optimize=True)


def save_rgb_bin(path: Path, rgb_f01: np.ndarray) -> None:
    """HWC float32 [0,1] contiguous."""
    path.write_bytes(np.ascontiguousarray(rgb_f01, dtype=np.float32).tobytes())


def to_u8(rgb_f01: np.ndarray) -> np.ndarray:
    return np.clip(np.rint(rgb_f01 * 255.0), 0, 255).astype(np.uint8)


# --- synthetic scene generators (HWC float32 [0,1]) ---

def scene_landscape(h: int, w: int, rng: np.random.Generator) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    sky = np.stack(
        [
            0.35 + 0.25 * (1 - yy / h),
            0.55 + 0.2 * (1 - yy / h),
            0.85 - 0.15 * (yy / h),
        ],
        axis=-1,
    )
    ground = np.stack(
        [
            0.25 + 0.15 * np.sin(xx / 18),
            0.45 + 0.2 * np.cos(xx / 22 + yy / 40),
            0.18 + 0.08 * np.sin(yy / 12),
        ],
        axis=-1,
    )
    horizon = int(0.42 * h)
    img = sky.copy()
    img[horizon:] = ground[horizon:]
    # distant hills
    for amp, freq, base in ((18, 0.02, 0.38), (10, 0.045, 0.40)):
        ridge = (base * h + amp * np.sin(xx[0] * freq + 1.3)).astype(np.int32)
        for x in range(w):
            y0 = int(np.clip(ridge[x], 0, h - 1))
            img[y0:horizon, x] = (0.22, 0.32, 0.28)
    # sun disk
    cy, cx = int(0.18 * h), int(0.72 * w)
    rr = (yy - cy) ** 2 + (xx - cx) ** 2
    sun = np.clip(1.0 - rr / (22**2), 0, 1)[..., None]
    img = np.clip(img + sun * np.array([0.35, 0.25, 0.05]), 0, 1)
    img += rng.normal(0, 0.004, img.shape).astype(np.float32)
    return np.clip(img, 0, 1).astype(np.float32)


def scene_building(h: int, w: int, rng: np.random.Generator) -> np.ndarray:
    img = np.full((h, w, 3), 0.62, dtype=np.float32)
    # facade grid
    for y in range(0, h, 16):
        img[y : y + 2, :] = (0.25, 0.25, 0.28)
    for x in range(0, w, 20):
        img[:, x : x + 2] = (0.22, 0.22, 0.26)
    # windows
    for y in range(6, h - 8, 16):
        for x in range(6, w - 10, 20):
            lit = rng.random() > 0.35
            color = (0.85, 0.8, 0.45) if lit else (0.15, 0.2, 0.35)
            img[y : y + 8, x : x + 10] = color
    # perspective-ish vertical gradient
    yy = np.linspace(0.9, 1.05, h, dtype=np.float32)[:, None, None]
    img = np.clip(img * yy, 0, 1)
    return img


def scene_text(h: int, w: int, rng: np.random.Generator) -> np.ndarray:
    img = np.full((h, w, 3), 0.92, dtype=np.float32)
    # high-contrast glyphs approximated as rectangles + strokes
    phrases = [
        ((20, 30), "blocks"),
        ((20, 80), "fine"),
        ((20, 130), "EDGE"),
        ((20, 180), "12345"),
    ]
    for (x0, y0), _ in phrases:
        for i, ch in enumerate(range(6)):
            x = x0 + i * 18
            thickness = 2 + (ch % 2)
            img[y0 : y0 + 22, x : x + thickness] = 0.05
            img[y0 : y0 + thickness, x : x + 12] = 0.05
            img[y0 + 20 : y0 + 22, x : x + 12] = 0.05
            if ch % 3 == 0:
                img[y0 + 10 : y0 + 12, x : x + 12] = 0.05
    # fine rule lines
    for y in range(210, 250, 3):
        img[y, 10:246] = 0.1
    img += rng.normal(0, 0.002, img.shape).astype(np.float32)
    return np.clip(img, 0, 1).astype(np.float32)


def scene_texture(h: int, w: int, rng: np.random.Generator) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    base = 0.35 + 0.15 * np.sin(xx / 3.5) * np.cos(yy / 4.2)
    veins = 0.1 * np.sin((xx + yy) / 2.2) * np.cos(xx / 5.5)
    noise = rng.normal(0, 0.03, (h, w)).astype(np.float32)
    g = np.clip(base + veins + noise, 0, 1)
    img = np.stack([g * 0.55, g * 0.75, g * 0.35], axis=-1)
    # speckles
    speck = rng.random((h, w)) > 0.992
    img[speck] = (0.9, 0.85, 0.2)
    return img.astype(np.float32)


def scene_vegetation(h: int, w: int, rng: np.random.Generator) -> np.ndarray:
    img = np.zeros((h, w, 3), dtype=np.float32)
    img[..., 1] = 0.25
    for _ in range(120):
        cy = rng.integers(0, h)
        cx = rng.integers(0, w)
        rad = int(rng.integers(4, 18))
        color = np.array(
            [rng.uniform(0.05, 0.25), rng.uniform(0.35, 0.75), rng.uniform(0.05, 0.2)],
            dtype=np.float32,
        )
        yy, xx = np.ogrid[-cy : h - cy, -cx : w - cx]
        mask = xx * xx + yy * yy <= rad * rad
        img[mask] = color
    # thin stems
    for x in range(8, w, 14):
        img[40:, x : x + 1] = (0.2, 0.12, 0.05)
    return np.clip(img, 0, 1)


def scene_natural_photoish(h: int, w: int, rng: np.random.Generator) -> np.ndarray:
    """Composite soft natural tones + detail islands."""
    a = scene_landscape(h, w, rng)
    b = scene_texture(h, w, rng)
    mix = 0.65 * a + 0.35 * b
    # add a few hard edges (fence-like)
    for x in range(40, 220, 28):
        mix[:, x : x + 2] = (0.15, 0.12, 0.1)
    return np.clip(mix, 0, 1).astype(np.float32)


SCENES = {
    "landscape": scene_landscape,
    "building": scene_building,
    "text": scene_text,
    "texture": scene_texture,
    "vegetation": scene_vegetation,
    "natural": scene_natural_photoish,
}


# --- degradations ---

def motion_kernel(length: int, angle_deg: float) -> np.ndarray:
    length = max(1, int(length))
    k = np.zeros((length, length), dtype=np.float32)
    k[length // 2, :] = 1.0
    if length == 1:
        return k
    m = cv2.getRotationMatrix2D((length / 2 - 0.5, length / 2 - 0.5), angle_deg, 1.0)
    k = cv2.warpAffine(k, m, (length, length))
    s = k.sum()
    if s > 0:
        k /= s
    return k


def apply_motion(rgb: np.ndarray, length: int, angle_deg: float) -> np.ndarray:
    k = motion_kernel(length, angle_deg)
    out = cv2.filter2D(rgb, -1, k, borderType=cv2.BORDER_REFLECT_101)
    return np.clip(out, 0, 1).astype(np.float32)


def apply_gaussian(rgb: np.ndarray, sigma: float) -> np.ndarray:
    # odd ksize from sigma
    k = max(3, int(math.ceil(sigma * 3) * 2 + 1))
    out = cv2.GaussianBlur(rgb, (k, k), sigmaX=sigma, sigmaY=sigma, borderType=cv2.BORDER_REFLECT_101)
    return np.clip(out, 0, 1).astype(np.float32)


def apply_defocus(rgb: np.ndarray, radius: int) -> np.ndarray:
    r = max(1, int(radius))
    k = np.zeros((2 * r + 1, 2 * r + 1), dtype=np.float32)
    cv2.circle(k, (r, r), r, 1.0, -1)
    k /= k.sum()
    out = cv2.filter2D(rgb, -1, k, borderType=cv2.BORDER_REFLECT_101)
    return np.clip(out, 0, 1).astype(np.float32)


def load_photo_crop(path: Path, size: int, rng: np.random.Generator) -> np.ndarray:
    bgr = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if bgr is None:
        raise RuntimeError(f"failed to read {path}")
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    h, w = rgb.shape[:2]
    side = min(h, w)
    y0 = int(rng.integers(0, max(1, h - side + 1)))
    x0 = int(rng.integers(0, max(1, w - side + 1)))
    crop = rgb[y0 : y0 + side, x0 : x0 + side]
    resized = cv2.resize(crop, (size, size), interpolation=cv2.INTER_AREA)
    return np.clip(resized, 0, 1).astype(np.float32)


def add_entry(manifest: list, entry: dict, clean: np.ndarray, blur: np.ndarray) -> None:
    eid = entry["id"]
    save_png(OUT / "clean" / f"{eid}.png", to_u8(clean))
    save_png(OUT / "blurred" / f"{eid}.png", to_u8(blur))
    save_rgb_bin(OUT / "clean" / f"{eid}.f32", clean)
    save_rgb_bin(OUT / "blurred" / f"{eid}.f32", blur)
    entry["clean_png"] = f"clean/{eid}.png"
    entry["blurred_png"] = f"blurred/{eid}.png"
    entry["clean_f32"] = f"clean/{eid}.f32"
    entry["blurred_f32"] = f"blurred/{eid}.f32"
    entry["height"] = int(clean.shape[0])
    entry["width"] = int(clean.shape[1])
    entry["has_reference"] = True
    manifest.append(entry)


def main() -> None:
    ensure_dirs()
    rng = np.random.default_rng(SEED)
    manifest: list[dict] = []

    # Procedural synthetic × degradations
    motion_cfgs = [
        {"length": 9, "angle_deg": 0},
        {"length": 15, "angle_deg": 30},
        {"length": 21, "angle_deg": 90},
        {"length": 17, "angle_deg": 135},
    ]
    gauss_sigmas = [1.0, 2.0, 3.5]
    defocus_radii = [3, 5, 8]

    for scene_name, gen in SCENES.items():
        clean = gen(SIZE, SIZE, rng)
        for m in motion_cfgs:
            blur = apply_motion(clean, m["length"], m["angle_deg"])
            add_entry(
                manifest,
                {
                    "id": f"synth_{scene_name}_motion_L{m['length']}_A{m['angle_deg']}",
                    "kind": "synthetic",
                    "category": scene_name,
                    "degradation": {"type": "motion", **m},
                },
                clean,
                blur,
            )
        for sigma in gauss_sigmas:
            blur = apply_gaussian(clean, sigma)
            add_entry(
                manifest,
                {
                    "id": f"synth_{scene_name}_gauss_s{sigma}",
                    "kind": "synthetic",
                    "category": scene_name,
                    "degradation": {"type": "gaussian", "sigma": sigma},
                },
                clean,
                blur,
            )
        for r in defocus_radii:
            blur = apply_defocus(clean, r)
            add_entry(
                manifest,
                {
                    "id": f"synth_{scene_name}_defocus_r{r}",
                    "kind": "synthetic",
                    "category": scene_name,
                    "degradation": {"type": "defocus", "radius": r},
                },
                clean,
                blur,
            )

    # Photo-sourced with known degradation (GT exists)
    photo_paths = [
        Path(r"C:\Windows\Web\Wallpaper\Theme1\img1.jpg"),
        Path(r"C:\Windows\Web\Wallpaper\Theme1\img2.jpg"),
        Path(r"C:\Windows\Web\Wallpaper\Theme1\img3.jpg"),
        Path(r"C:\Windows\Web\Wallpaper\Theme1\img4.jpg"),
        Path(r"C:\Windows\Web\Screen\img100.jpg"),
        Path(r"C:\Windows\Web\Screen\img102.jpg"),
    ]
    photo_deg = [
        {"type": "motion", "length": 13, "angle_deg": 15},
        {"type": "motion", "length": 19, "angle_deg": 70},
        {"type": "gaussian", "sigma": 2.5},
        {"type": "defocus", "radius": 6},
    ]
    for i, p in enumerate(photo_paths):
        if not p.is_file():
            continue
        clean = load_photo_crop(p, SIZE, rng)
        deg = photo_deg[i % len(photo_deg)]
        if deg["type"] == "motion":
            blur = apply_motion(clean, deg["length"], deg["angle_deg"])
        elif deg["type"] == "gaussian":
            blur = apply_gaussian(clean, deg["sigma"])
        else:
            blur = apply_defocus(clean, deg["radius"])
        add_entry(
            manifest,
            {
                "id": f"photo_{p.stem}_{deg['type']}",
                "kind": "photo_synthetic",
                "category": "natural_photograph",
                "source_file": str(p),
                "degradation": deg,
            },
            clean,
            blur,
        )

    # Real / no-reference: original photos (may be sharp or soft) — visual only
    real_sources = [
        Path(r"C:\Windows\Web\Wallpaper\Theme1\img13.jpg"),
        Path(r"C:\Windows\Web\Wallpaper\Windows\img0.jpg"),
        Path(r"C:\Windows\Web\Screen\img101.png"),
        Path(r"C:\Windows\Web\Screen\img104.jpg"),
        Path(r"C:\Windows\Web\Wallpaper\Theme2\img10.jpg"),
    ]
    for p in real_sources:
        if not p.is_file():
            continue
        clean = load_photo_crop(p, SIZE, rng)
        # Also create a stronger camera-shake-like variant labeled as real_blurred visual sample
        # with GT for side analysis but marked separately — user said preserve originals for real.
        eid = f"real_{p.stem}_as_is"
        save_png(OUT / "real_inputs" / f"{eid}.png", to_u8(clean))
        save_rgb_bin(OUT / "real_inputs" / f"{eid}.f32", clean)
        manifest.append(
            {
                "id": eid,
                "kind": "real_noref",
                "category": "real_photograph",
                "source_file": str(p),
                "notes": "Cropped real photograph; no clean reference. Visual inspection only.",
                "has_reference": False,
                "input_png": f"real_inputs/{eid}.png",
                "input_f32": f"real_inputs/{eid}.f32",
                "height": SIZE,
                "width": SIZE,
            }
        )
        # Camera-shake proxy from same crop for visual "blurred photo" gallery WITH reference
        # labeled photo_synthetic already covers GT; add one shake labeled for visual set
        shake = apply_motion(clean, 23, 25)
        add_entry(
            manifest,
            {
                "id": f"realish_{p.stem}_shake",
                "kind": "photo_synthetic",
                "category": "camera_shake_proxy",
                "source_file": str(p),
                "degradation": {"type": "motion", "length": 23, "angle_deg": 25, "intent": "camera_shake"},
            },
            clean,
            shake,
        )
        moving = apply_motion(clean, 27, 0)
        add_entry(
            manifest,
            {
                "id": f"realish_{p.stem}_moving",
                "kind": "photo_synthetic",
                "category": "moving_object_proxy",
                "source_file": str(p),
                "degradation": {"type": "motion", "length": 27, "angle_deg": 0, "intent": "moving_object"},
            },
            clean,
            moving,
        )
        soft = apply_defocus(clean, 7)
        add_entry(
            manifest,
            {
                "id": f"realish_{p.stem}_soft",
                "kind": "photo_synthetic",
                "category": "out_of_focus_proxy",
                "source_file": str(p),
                "degradation": {"type": "defocus", "radius": 7, "intent": "out_of_focus"},
            },
            clean,
            soft,
        )

    # Perf timing tensors (clean identity; degradation light) at 128/256/512
    for side in (128, 256, 512):
        clean = scene_natural_photoish(side, side, rng)
        blur = apply_motion(clean, max(5, side // 20), 20)
        eid = f"perf_{side}"
        save_rgb_bin(OUT / "blurred" / f"{eid}.f32", blur)
        save_rgb_bin(OUT / "clean" / f"{eid}.f32", clean)
        save_png(OUT / "blurred" / f"{eid}.png", to_u8(blur))
        save_png(OUT / "clean" / f"{eid}.png", to_u8(clean))
        manifest.append(
            {
                "id": eid,
                "kind": "perf",
                "category": "timing",
                "has_reference": True,
                "degradation": {"type": "motion", "length": max(5, side // 20), "angle_deg": 20},
                "clean_f32": f"clean/{eid}.f32",
                "blurred_f32": f"blurred/{eid}.f32",
                "clean_png": f"clean/{eid}.png",
                "blurred_png": f"blurred/{eid}.png",
                "height": side,
                "width": side,
            }
        )

    meta = {
        "seed": SEED,
        "default_size": SIZE,
        "padding": "external zero right/bottom to multiple of 16 (NAFNet official)",
        "model": "vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx",
        "entries": manifest,
    }
    (OUT / "manifest.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"wrote {len(manifest)} entries → {OUT}")


if __name__ == "__main__":
    main()
