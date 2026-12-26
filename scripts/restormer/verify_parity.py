"""PyTorch ↔ ONNX Runtime (CPU) numerical parity for Restormer DPDD Single.

Usage:
  python scripts/restormer/verify_parity.py \\
    vendor/models/restormer-dpdd-single/single_image_defocus_deblurring.pth \\
    vendor/models/restormer-dpdd-single/restormer-dpdd-single.onnx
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

from export_restormer import load_params
from restormer_arch import build_dpdd_single, reflect_pad_to_multiple

ROOT = Path(__file__).resolve().parents[2]

# Measured maxAbs ≤ ~3.7e-6 @384² on this host; keep ~50× headroom.
DEFAULT_MAX_ABS = 2e-4
DEFAULT_MEAN_ABS = 2e-5
# Documented acceptance floor after Stage 6.1A measurement:
#   maxAbs ≤ 1e-5 and meanAbs ≤ 1e-6 are expected; thresholds above are fail-safe.


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def inspect_onnx(path: Path) -> dict:
    model = onnx.load(str(path))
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

    ops = Counter(n.op_type for n in model.graph.node)
    return {
        "ir_version": model.ir_version,
        "opset": opset,
        "producer": model.producer_name,
        "inputs": [tensor_info(i) for i in model.graph.input if i.name and not i.name.startswith("onnx::")],
        "outputs": [tensor_info(o) for o in model.graph.output],
        "operators": dict(sorted(ops.items())),
        "num_nodes": len(model.graph.node),
        "sha256": sha256_file(path),
        "bytes": path.stat().st_size,
    }


def pytorch_infer(model: torch.nn.Module, x: torch.Tensor) -> torch.Tensor:
    model.eval()
    with torch.no_grad():
        padded, (h, w) = reflect_pad_to_multiple(x, 8)
        y = model(padded)
        y = y[:, :, :h, :w]
        return torch.clamp(y, 0, 1)


def onnx_infer(session: ort.InferenceSession, x: np.ndarray) -> np.ndarray:
    xt = torch.from_numpy(x)
    padded, (h, w) = reflect_pad_to_multiple(xt, 8)
    feed = {session.get_inputs()[0].name: padded.numpy()}
    out = session.run(None, feed)[0]
    out = out[:, :, :h, :w]
    return np.clip(out, 0, 1)


def compare(a: np.ndarray, b: np.ndarray) -> dict:
    diff = np.abs(a.astype(np.float64) - b.astype(np.float64))
    denom = np.maximum(np.abs(a.astype(np.float64)), 1e-8)
    rel = diff / denom
    return {
        "maxAbs": float(diff.max()),
        "meanAbs": float(diff.mean()),
        "maxRel": float(rel.max()),
        "meanRel": float(rel.mean()),
        "hasNan": bool(np.isnan(a).any() or np.isnan(b).any()),
        "hasInf": bool(np.isinf(a).any() or np.isinf(b).any()),
        "shape": list(a.shape),
        "outMin": float(a.min()),
        "outMax": float(a.max()),
    }


def main(pth_path: str, onnx_path: str) -> int:
    pth = Path(pth_path)
    onnx_p = Path(onnx_path)

    model = build_dpdd_single()
    params = load_params(pth)
    missing, unexpected = model.load_state_dict(params, strict=True)
    assert not missing and not unexpected

    sess = ort.InferenceSession(str(onnx_p), providers=["CPUExecutionProvider"])
    meta = inspect_onnx(onnx_p)

    shapes = [
        (64, 64),
        (128, 128),
        (256, 256),
        (384, 384),
        (63, 63),  # odd
        (100, 80),  # non-square
        (255, 241),  # odd non-square
    ]

    torch.manual_seed(0)
    results = []
    failures = []
    for h, w in shapes:
        x = torch.rand(1, 3, h, w)
        # deterministic RGB pattern for channel check
        x[:, 0] = x[:, 0] * 0.7 + 0.1
        x[:, 1] = x[:, 1] * 0.5 + 0.2
        x[:, 2] = x[:, 2] * 0.3 + 0.3
        pt = pytorch_infer(model, x).numpy()
        on = onnx_infer(sess, x.numpy())
        stats = compare(pt, on)
        stats["hw"] = [h, w]
        ok = (
            not stats["hasNan"]
            and not stats["hasInf"]
            and stats["maxAbs"] <= DEFAULT_MAX_ABS
            and stats["meanAbs"] <= DEFAULT_MEAN_ABS
            and stats["shape"] == [1, 3, h, w]
        )
        stats["ok"] = ok
        results.append(stats)
        status = "PASS" if ok else "FAIL"
        print(
            f"  {status} {h}x{w} maxAbs={stats['maxAbs']:.3e} meanAbs={stats['meanAbs']:.3e} "
            f"range=[{stats['outMin']:.4f},{stats['outMax']:.4f}]"
        )
        if not ok:
            failures.append(stats)

    # Channel sanity: red-dominant input should not swap channels vs PT
    x = torch.zeros(1, 3, 64, 64)
    x[:, 0] = 0.9
    x[:, 1] = 0.1
    x[:, 2] = 0.05
    pt = pytorch_infer(model, x).numpy()
    on = onnx_infer(sess, x.numpy())
    ch = {
        "ptMeans": [float(pt[0, c].mean()) for c in range(3)],
        "onnxMeans": [float(on[0, c].mean()) for c in range(3)],
        "maxAbs": float(np.abs(pt - on).max()),
    }
    print(f"  channel probe means PT={ch['ptMeans']} ONNX={ch['onnxMeans']} maxAbs={ch['maxAbs']:.3e}")

    report = {
        "ok": len(failures) == 0,
        "thresholds": {"maxAbs": DEFAULT_MAX_ABS, "meanAbs": DEFAULT_MEAN_ABS},
        "onnx": meta,
        "cases": results,
        "channelProbe": ch,
        "failures": failures,
    }
    out = ROOT / "docs" / "research" / "restormer-dpdd" / "parity.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"wrote {out}")
    print("OVERALL", "PASS" if report["ok"] else "FAIL")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2]))
