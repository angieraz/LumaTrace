"""
LumaTrace Stage 4.2A — optional provenance check for the vendored Real-ESRGAN ONNX.

Loads the official realesr-general-x4v3.pth into SRVGGNetCompact (architecture taken from
the vendored export_realesr.py) and compares PyTorch output with the vendored ONNX run in
onnxruntime. Requires: torch, onnxruntime, numpy. Not part of the browser runtime.

Usage: python scripts/sr/verify-model-parity.py <path-to-realesr-general-x4v3.pth>
"""
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch

ROOT = Path(__file__).resolve().parents[2]
MODEL_DIR = ROOT / "vendor" / "models" / "realesr-general-x4v3"
ONNX_PATH = MODEL_DIR / "realesr-general-x4v3.onnx"
EXPECTED_PTH_SHA256 = "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"
MAX_ABS_TOLERANCE = 1e-4


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_arch():
    spec = importlib.util.spec_from_file_location("export_realesr", MODEL_DIR / "export_realesr.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.SRVGGNetCompact


def main(pth_path: str) -> int:
    pth = Path(pth_path)
    pth_hash = sha256(pth)
    if pth_hash != EXPECTED_PTH_SHA256:
        print(json.dumps({"status": "error", "reason": "pth sha256 mismatch", "got": pth_hash}))
        return 1

    SRVGGNetCompact = load_arch()
    state = torch.load(pth, map_location="cpu", weights_only=True)
    params = state.get("params", state)
    model = SRVGGNetCompact(num_in_ch=3, num_out_ch=3, num_feat=64, num_conv=32, upscale=4, act_type="prelu")
    model.load_state_dict(params, strict=True)
    model.eval()

    session = ort.InferenceSession(str(ONNX_PATH), providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(1234)
    results = []
    for h, w in [(64, 64), (37, 100), (17, 23)]:
        x = rng.random((1, 3, h, w), dtype=np.float32)
        with torch.no_grad():
            ref = model(torch.from_numpy(x)).numpy()
        out = session.run(["output"], {"input": x})[0]
        max_abs = float(np.max(np.abs(ref - out)))
        results.append({
            "input": [h, w],
            "output": list(out.shape),
            "expected": [1, 3, h * 4, w * 4],
            "maxAbsDiff": max_abs,
            "ok": list(out.shape) == [1, 3, h * 4, w * 4] and max_abs <= MAX_ABS_TOLERANCE,
        })

    ok = all(r["ok"] for r in results)
    print(json.dumps({
        "status": "ok" if ok else "error",
        "pthSha256": pth_hash,
        "onnxSha256": sha256(ONNX_PATH),
        "torch": torch.__version__,
        "onnxruntime": ort.__version__,
        "tolerance": MAX_ABS_TOLERANCE,
        "results": results,
    }, indent=2))
    return 0 if ok else 1


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
