"""Graph inspect + PyTorch↔ONNX parity for NAFNet-GoPro-width32 export.

Usage:
  python scripts/nafnet/verify_nafnet.py <official.pth> <exported.onnx> [opencv_ref.onnx]
"""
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

from nafnet_arch import build_gopro_width32
from export_nafnet import load_params


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def inspect_onnx(path: Path) -> dict:
    model = onnx.load(str(path))
    graph = model.graph
    opset = None
    for o in model.opset_import:
        if o.domain in ("", "ai.onnx"):
            opset = o.version
            break

    def tensor_info(vi):
        t = vi.type.tensor_type
        dims = []
        for d in t.shape.dim:
            if d.dim_param:
                dims.append(d.dim_param)
            elif d.dim_value:
                dims.append(int(d.dim_value))
            else:
                dims.append("?")
        elem = t.elem_type
        dtype = onnx.helper.tensor_dtype_to_np_dtype(elem).name if elem else "?"
        return {"name": vi.name, "shape": dims, "dtype": dtype}

    ops = Counter(n.op_type for n in graph.node)
    return {
        "ir_version": model.ir_version,
        "opset": opset,
        "producer": model.producer_name,
        "inputs": [tensor_info(i) for i in graph.input if i.name and not i.name.startswith("onnx::")],
        "outputs": [tensor_info(o) for o in graph.output],
        "operators": dict(sorted(ops.items())),
        "num_nodes": len(graph.node),
        "sha256": sha256_file(path),
        "bytes": path.stat().st_size,
    }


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
    n, c, h, w = x.shape
    ph = (padder - h % padder) % padder
    pw = (padder - w % padder) % padder
    if ph or pw:
        x = np.pad(x, ((0, 0), (0, 0), (0, ph), (0, pw)), mode="constant")
    out = session.run(None, {session.get_inputs()[0].name: x.astype(np.float32)})[0]
    return out[:, :, :h, :w]


def parity(
    model: torch.nn.Module,
    session: ort.InferenceSession,
    shapes: list[tuple[int, int]],
    seed: int = 0,
) -> list[dict]:
    results = []
    rng = np.random.default_rng(seed)
    for h, w in shapes:
        arr = rng.random((1, 3, h, w), dtype=np.float32)
        # Deterministic RGB [0,1] NCHW
        t = torch.from_numpy(arr.copy())
        pt = pytorch_forward(model, t).numpy()
        on = ort_forward(session, arr)
        diff = np.abs(pt - on)
        results.append(
            {
                "shape": [1, 3, h, w],
                "max_abs": float(diff.max()),
                "mean_abs": float(diff.mean()),
                "pt_mean": float(pt.mean()),
                "onnx_mean": float(on.mean()),
            }
        )
    return results


def cross_onnx(
    our: ort.InferenceSession,
    other: ort.InferenceSession,
    shapes: list[tuple[int, int]],
    seed: int = 1,
) -> list[dict]:
    results = []
    rng = np.random.default_rng(seed)
    for h, w in shapes:
        # Both need padder 16
        arr = rng.random((1, 3, h, w), dtype=np.float32)
        a = ort_forward(our, arr)
        try:
            b = ort_forward(other, arr)
        except Exception as e:  # noqa: BLE001
            results.append({"shape": [1, 3, h, w], "error": str(e)})
            continue
        if a.shape != b.shape:
            results.append(
                {
                    "shape": [1, 3, h, w],
                    "error": f"shape mismatch {a.shape} vs {b.shape}",
                }
            )
            continue
        diff = np.abs(a - b)
        results.append(
            {
                "shape": [1, 3, h, w],
                "max_abs": float(diff.max()),
                "mean_abs": float(diff.mean()),
            }
        )
    return results


def main(pth: str, onnx_path: str, opencv_onnx: str | None = None) -> int:
    pth_p = Path(pth)
    onnx_p = Path(onnx_path)
    report: dict = {
        "pth_sha256": sha256_file(pth_p),
        "pth_bytes": pth_p.stat().st_size,
        "onnx_inspect": inspect_onnx(onnx_p),
    }

    model = build_gopro_width32()
    model.load_state_dict(load_params(pth_p), strict=True)
    model.eval()

    sess = ort.InferenceSession(str(onnx_p), providers=["CPUExecutionProvider"])
    shapes = [(64, 64), (128, 128), (256, 256), (100, 80), (255, 255)]
    report["parity_pytorch_vs_onnx"] = parity(model, sess, shapes)

    if opencv_onnx and Path(opencv_onnx).is_file():
        other = ort.InferenceSession(opencv_onnx, providers=["CPUExecutionProvider"])
        report["opencv_onnx_sha256"] = sha256_file(Path(opencv_onnx))
        report["opencv_onnx_bytes"] = Path(opencv_onnx).stat().st_size
        report["opencv_inspect"] = inspect_onnx(Path(opencv_onnx))
        # Multiples of 16 only for fair compare
        report["cross_our_vs_opencv"] = cross_onnx(
            sess, other, [(64, 64), (128, 128), (256, 256)]
        )

    max_abs = max(r["max_abs"] for r in report["parity_pytorch_vs_onnx"])
    # Deep residual CNN: fp32 ORT vs PyTorch typically ~1e-4; gate at 5e-4.
    report["parity_ok"] = max_abs < 5e-4
    report["parity_max_abs"] = max_abs
    report["parity_threshold"] = 5e-4

    out = Path(onnx_p).with_suffix(".verify.json")
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    print(f"wrote {out}")
    return 0 if report["parity_ok"] else 1


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    oc = sys.argv[3] if len(sys.argv) > 3 else None
    raise SystemExit(main(sys.argv[1], sys.argv[2], oc))
