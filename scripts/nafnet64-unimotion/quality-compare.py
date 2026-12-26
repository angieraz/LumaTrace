"""Isolated quality compare: blurry vs NAFNet-w32 vs UniMotion NAFNet-64.

Uses desktop ONNX Runtime CPU for both ONNX models (identical host path).
Selects a small curated subset from docs/research/nafnet-quality/.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
QUALITY = ROOT / "docs/research/nafnet-quality"
OUT = ROOT / "docs/research/nafnet64-unimotion/quality"
W32 = ROOT / "vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx"
W64 = ROOT / "docs/research/nafnet64-unimotion/nafnet64-unimotion-plain.onnx"

# Curated subset covering motion / shake / sharp / gaussian / text / texture.
CASES = [
    "photo_img1_motion",
    "photo_img100_motion",
    "realish_img104_shake",
    "realish_img104_moving",
    "realish_img104_soft",
    "synth_building_motion_L15_A30",
    "synth_landscape_motion_L17_A135",
    "synth_text_motion_L15_A30",
    "synth_texture_gauss_s2.0",
    "synth_texture_motion_L15_A30",
]


def pad_nchw(x: np.ndarray, multiple: int = 16) -> tuple[np.ndarray, int, int]:
    _, _, h, w = x.shape
    ph = (multiple - h % multiple) % multiple
    pw = (multiple - w % multiple) % multiple
    if ph or pw:
        x = np.pad(x, ((0, 0), (0, 0), (0, ph), (0, pw)), mode="constant")
    return x, h, w


def load_rgb01(path: Path) -> np.ndarray:
    img = Image.open(path).convert("RGB")
    arr = np.asarray(img).astype(np.float32) / 255.0
    return arr.transpose(2, 0, 1)[None]


def save_rgb01(path: Path, x: np.ndarray) -> None:
    y = np.clip(x[0].transpose(1, 2, 0), 0, 1)
    Image.fromarray((y * 255).astype(np.uint8)).save(path)


def psnr(a: np.ndarray, b: np.ndarray) -> float:
    mse = float(np.mean((a - b) ** 2))
    if mse <= 1e-12:
        return 99.0
    return 10.0 * math.log10(1.0 / mse)


def ssim_simple(a: np.ndarray, b: np.ndarray) -> float:
    # Channel-mean SSIM approximation (not full windowed SSIM).
    vals = []
    for c in range(3):
        x = a[0, c].ravel()
        y = b[0, c].ravel()
        mx, my = x.mean(), y.mean()
        vx, vy = x.var(), y.var()
        cov = ((x - mx) * (y - my)).mean()
        c1, c2 = 0.01**2, 0.03**2
        vals.append(((2 * mx * my + c1) * (2 * cov + c2)) / ((mx**2 + my**2 + c1) * (vx + vy + c2) + 1e-12))
    return float(np.mean(vals))


def run(session: ort.InferenceSession, x: np.ndarray) -> np.ndarray:
    padded, h, w = pad_nchw(x)
    y = session.run(None, {session.get_inputs()[0].name: padded.astype(np.float32)})[0]
    return y[:, :, :h, :w]


def clip_pct(x: np.ndarray) -> float:
    return float(100.0 * np.mean((x < 0) | (x > 1)))


def max_abs(x: np.ndarray) -> float:
    return float(np.max(np.abs(x)))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    s32 = ort.InferenceSession(str(W32), so, providers=["CPUExecutionProvider"])
    s64 = ort.InferenceSession(str(W64), so, providers=["CPUExecutionProvider"])

    manifest = json.loads((QUALITY / "manifest.json").read_text(encoding="utf-8"))
    by_id = {e["id"]: e for e in manifest.get("entries", manifest if isinstance(manifest, list) else [])}
    # Support alternate manifest shapes
    if not by_id and isinstance(manifest, dict) and "cases" in manifest:
        by_id = {e["id"]: e for e in manifest["cases"]}

    rows = []
    for cid in CASES:
        blur_path = QUALITY / "blurred" / f"{cid}.png"
        clean_path = QUALITY / "clean" / f"{cid}.png"
        if not blur_path.exists():
            # try jpg / nested
            alts = list((QUALITY / "blurred").glob(f"{cid}.*"))
            if not alts:
                rows.append({"id": cid, "error": "missing blur"})
                continue
            blur_path = alts[0]
        clean = load_rgb01(clean_path) if clean_path.exists() else None
        blur = load_rgb01(blur_path)

        y32 = run(s32, blur)
        y64 = run(s64, blur)
        save_rgb01(OUT / f"{cid}__blur.png", blur)
        if clean is not None:
            save_rgb01(OUT / f"{cid}__clean.png", clean)
        save_rgb01(OUT / f"{cid}__w32.png", y32)
        save_rgb01(OUT / f"{cid}__w64uni.png", y64)

        row = {
            "id": cid,
            "w32": {
                "range": [float(y32.min()), float(y32.max())],
                "clip_pct": clip_pct(y32),
                "max_abs": max_abs(y32),
            },
            "w64uni": {
                "range": [float(y64.min()), float(y64.max())],
                "clip_pct": clip_pct(y64),
                "max_abs": max_abs(y64),
            },
        }
        if clean is not None:
            row["blur_psnr"] = psnr(blur, clean)
            row["w32_psnr"] = psnr(np.clip(y32, 0, 1), clean)
            row["w64_psnr"] = psnr(np.clip(y64, 0, 1), clean)
            row["w32_ssim"] = ssim_simple(np.clip(y32, 0, 1), clean)
            row["w64_ssim"] = ssim_simple(np.clip(y64, 0, 1), clean)
            row["delta_psnr_w64_minus_w32"] = row["w64_psnr"] - row["w32_psnr"]
        rows.append(row)
        print(cid, row.get("delta_psnr_w64_minus_w32"), "w32", row["w32"]["clip_pct"], "w64", row["w64uni"]["clip_pct"])

    report = {"cases": rows, "w32": str(W32), "w64": str(W64)}
    (OUT / "compare.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("wrote", OUT / "compare.json")


if __name__ == "__main__":
    main()
