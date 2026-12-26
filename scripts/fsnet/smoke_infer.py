"""Minimal PyTorch smoke test for official FSNet GoPro weights (Stage 7.3A).

Mirrors Motion_deblurring/eval.py: reflect-pad H/W to a multiple of 8, take
output[2], crop, clamp[0,1]. Does not export ONNX.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
ARCH_DIR = Path(__file__).resolve().parent
PKL = ROOT / "vendor" / "models" / "fsnet" / "gopro.pkl"
OUT_DIR = ROOT / "docs" / "research" / "fsnet" / "smoke"
FACTOR = 8

SHAPES = [
    (64, 64, "square_64"),
    (128, 128, "square_128"),
    (96, 80, "nonsquare_96x80"),
    (63, 63, "odd_63"),
    (100, 81, "odd_nonsquare_100x81"),
    (256, 256, "square_256"),
]


def reflect_pad_to_factor(x: torch.Tensor, factor: int = FACTOR) -> tuple[torch.Tensor, int, int]:
    h, w = x.shape[-2:]
    H = ((h + factor - 1) // factor) * factor
    W = ((w + factor - 1) // factor) * factor
    padh = H - h
    padw = W - w
    if padh or padw:
        x = F.pad(x, (0, padw, 0, padh), "reflect")
    return x, h, w


def to_png(t: torch.Tensor, path: Path) -> None:
    arr = t.detach().cpu().clamp(0, 1).permute(1, 2, 0).numpy()
    img = (arr * 255.0 + 0.5).astype(np.uint8)
    Image.fromarray(img, mode="RGB").save(path)


def make_input(h: int, w: int, seed: int) -> torch.Tensor:
    g = torch.Generator().manual_seed(seed)
    yy = torch.linspace(0, 1, h).view(h, 1).expand(h, w)
    xx = torch.linspace(0, 1, w).view(1, w).expand(h, w)
    noise = torch.rand(h, w, generator=g) * 0.15
    r = (0.25 + 0.55 * xx + noise).clamp(0, 1)
    gch = (0.20 + 0.50 * yy + 0.10 * noise).clamp(0, 1)
    b = (0.35 + 0.40 * (1 - xx) * yy).clamp(0, 1)
    return torch.stack([r, gch, b], 0).unsqueeze(0)


def maybe_real_fixture() -> torch.Tensor | None:
    png = ROOT / "docs" / "research" / "nafnet-quality" / "real_inputs" / "real_img0_as_is.png"
    if not png.exists():
        return None
    img = Image.open(png).convert("RGB")
    arr = np.asarray(img, dtype=np.float32) / 255.0
    return torch.from_numpy(arr).permute(2, 0, 1).unsqueeze(0)


def reset_avgpool_cache(model: torch.nn.Module) -> None:
    """Official AvgPool2d stores kernel_size on first forward from train_size=256.

    Mixed-size sequential calls would otherwise reuse the first image's window.
    Official eval.py processes one GoPro resolution, so this does not arise there.
    """
    for m in model.modules():
        if m.__class__.__name__ == "AvgPool2d":
            m.kernel_size = None


def run_one(model: torch.nn.Module, x: torch.Tensor, tag: str) -> dict:
    assert x.ndim == 4 and x.shape[1] == 3
    h0, w0 = int(x.shape[2]), int(x.shape[3])
    reset_avgpool_cache(model)
    padded, h, w = reflect_pad_to_factor(x)
    t0 = time.perf_counter()
    with torch.no_grad():
        outs = model(padded)
        pred = outs[2][:, :, :h, :w]
    infer_s = time.perf_counter() - t0
    clip = pred.clamp(0, 1)
    finite = bool(torch.isfinite(pred).all().item())
    rec = {
        "id": tag,
        "in_hw": [h0, w0],
        "padded_hw": [int(padded.shape[2]), int(padded.shape[3])],
        "out_hw": [int(pred.shape[2]), int(pred.shape[3])],
        "n_outputs": len(outs),
        "out_min": float(pred.min()),
        "out_max": float(pred.max()),
        "clip_min": float(clip.min()),
        "clip_max": float(clip.max()),
        "nan": int(torch.isnan(pred).sum()),
        "posInf": int(torch.isposinf(pred).sum()),
        "negInf": int(torch.isneginf(pred).sum()),
        "finite": finite,
        "shape_ok": pred.shape == x.shape,
        "infer_s": round(infer_s, 4),
    }
    rec["ok"] = rec["finite"] and rec["shape_ok"] and rec["n_outputs"] == 3
    to_png(x[0], OUT_DIR / f"{tag}__input.png")
    to_png(clip[0], OUT_DIR / f"{tag}__output.png")
    print(
        f"{tag} {h0}x{w0} -> {rec['out_hw']} pad {rec['padded_hw']} "
        f"range [{rec['out_min']:.4f},{rec['out_max']:.4f}] finite={finite} {infer_s:.2f}s"
    )
    return rec


def main() -> int:
    sys.path.insert(0, str(ARCH_DIR.parent))
    from fsnet.FSNet import build_net  # noqa: WPS433

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    state = torch.load(PKL, map_location="cpu", weights_only=False)
    model = build_net()
    model.load_state_dict(state["model"], strict=True)
    model.eval()

    cases = []
    failures = []
    for h, w, tag in SHAPES:
        x = make_input(h, w, seed=20261208 + h * 1000 + w)
        rec = run_one(model, x, tag)
        cases.append(rec)
        if not rec["ok"]:
            failures.append(tag)

    real = maybe_real_fixture()
    if real is not None:
        rec = run_one(model, real, "real_img0_as_is")
        cases.append(rec)
        if not rec["ok"]:
            failures.append("real_img0_as_is")
    else:
        print("real_img0 fixture missing — skipped")

    report = {
        "stage": "7.3A",
        "checkpoint": str(PKL.as_posix()),
        "pad": "reflect to multiple of 8 (official eval.py)",
        "output_index": 2,
        "clamp": "[0,1] for PNG only; raw stats recorded unclamped",
        "cases": cases,
        "ok": not failures,
        "failures": failures,
    }
    out_json = ROOT / "docs" / "research" / "fsnet" / "smoke.json"
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"ok": report["ok"], "failures": failures, "n": len(cases)}, indent=2))
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
