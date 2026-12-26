"""PyTorch ↔ ONNX Runtime parity for UniMotionDeblur NAFNet-64 export."""
from __future__ import annotations

import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch

from export_nafnet64 import load_params
from nafnet_arch import build_width64

# Acceptance: max abs error vs float32 Torch (same thresholds used for w32).
MAX_ABS_PASS = 1e-4
MEAN_ABS_PASS = 1e-5


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def pad_to_multiple(x: torch.Tensor, multiple: int) -> tuple[torch.Tensor, tuple[int, int]]:
    _, _, h, w = x.shape
    ph = (multiple - h % multiple) % multiple
    pw = (multiple - w % multiple) % multiple
    if ph or pw:
        x = torch.nn.functional.pad(x, (0, pw, 0, ph))
    return x, (h, w)


def pytorch_forward(model: torch.nn.Module, x: torch.Tensor) -> torch.Tensor:
    model.eval()
    with torch.no_grad():
        padded, (h, w) = pad_to_multiple(x, model.padder_size)
        y = model(padded)
        return y[:, :, :h, :w]


def ort_forward(session: ort.InferenceSession, x: np.ndarray, padder: int = 16) -> np.ndarray:
    _, _, h, w = x.shape
    ph = (padder - h % padder) % padder
    pw = (padder - w % padder) % padder
    if ph or pw:
        x = np.pad(x, ((0, 0), (0, 0), (0, ph), (0, pw)), mode="constant")
    out = session.run(None, {session.get_inputs()[0].name: x.astype(np.float32)})[0]
    return out[:, :, :h, :w]


def inspect_onnx(path: Path) -> dict:
    model = onnx.load(str(path))
    opset = None
    for o in model.opset_import:
        if o.domain in ("", "ai.onnx"):
            opset = o.version
            break
    ops = Counter(n.op_type for n in model.graph.node)
    return {
        "opset": opset,
        "ir_version": model.ir_version,
        "producer": model.producer_name,
        "num_nodes": len(model.graph.node),
        "operators": dict(sorted(ops.items())),
        "sha256": sha256_file(path),
        "bytes": path.stat().st_size,
        "inputs": [i.name for i in model.graph.input if i.name and not i.name.startswith("onnx::")],
        "outputs": [o.name for o in model.graph.output],
        "has_GAP": ops.get("GlobalAveragePool", 0),
    }


def main(pth: str, onnx_path: str, out_json: str) -> None:
    model = build_width64()
    params = load_params(Path(pth))
    model.load_state_dict(params, strict=True)
    model.eval()

    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    session = ort.InferenceSession(onnx_path, so, providers=["CPUExecutionProvider"])

    shapes = [(64, 64), (128, 128), (256, 256), (256, 384), (255, 255), (192, 320), (63, 97)]
    rows = []
    all_ok = True
    for i, (h, w) in enumerate(shapes):
        rng = np.random.default_rng(20261208 + i)
        x_np = rng.random((1, 3, h, w), dtype=np.float32)
        x_t = torch.from_numpy(x_np)
        y_t = pytorch_forward(model, x_t).numpy()
        y_o = ort_forward(session, x_np)
        diff = np.abs(y_t - y_o)
        max_abs = float(diff.max())
        mean_abs = float(diff.mean())
        rel = float(diff.mean() / (np.abs(y_t).mean() + 1e-12))
        finite = bool(np.isfinite(y_o).all() and np.isfinite(y_t).all())
        ok = finite and max_abs <= MAX_ABS_PASS and mean_abs <= MEAN_ABS_PASS
        all_ok = all_ok and ok
        rows.append(
            {
                "shape": [h, w],
                "max_abs": max_abs,
                "mean_abs": mean_abs,
                "rel_mean": rel,
                "finite": finite,
                "torch_range": [float(y_t.min()), float(y_t.max())],
                "ort_range": [float(y_o.min()), float(y_o.max())],
                "pass": ok,
            }
        )
        print(f"{h}x{w}: max={max_abs:.3e} mean={mean_abs:.3e} pass={ok}")

    report = {
        "pth_sha256": sha256_file(Path(pth)),
        "onnx": inspect_onnx(Path(onnx_path)),
        "thresholds": {"max_abs": MAX_ABS_PASS, "mean_abs": MEAN_ABS_PASS},
        "parity": rows,
        "all_pass": all_ok,
    }
    Path(out_json).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("wrote", out_json, "all_pass=", all_ok)
    if not all_ok:
        sys.exit(1)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        print("Usage: verify_parity.py <pth> <onnx> <out.json>")
        sys.exit(2)
    main(sys.argv[1], sys.argv[2], sys.argv[3])
