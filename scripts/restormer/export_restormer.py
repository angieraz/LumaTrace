"""Export Restormer DPDD Single from official .pth to ONNX (opset 17, NCHW, fp32).

Usage:
  python scripts/restormer/export_restormer.py \\
    vendor/models/restormer-dpdd-single/single_image_defocus_deblurring.pth \\
    vendor/models/restormer-dpdd-single/restormer-dpdd-single.onnx

Notes:
  - Graph expects H/W multiples of 8 (pad/crop outside, reflect, like demo.py).
  - Residual add is in-graph; clamp [0,1] is applied by the consumer (demo.py).
"""
from __future__ import annotations

import hashlib
import sys
from pathlib import Path

import torch

from restormer_arch import build_dpdd_single


def load_params(pth_path: Path) -> dict:
    state = torch.load(pth_path, map_location="cpu", weights_only=False)
    if isinstance(state, dict) and "params" in state:
        return state["params"]
    if isinstance(state, dict) and all(hasattr(v, "shape") for v in state.values()):
        return state
    raise KeyError(f"Unrecognized checkpoint keys: {list(state.keys())[:20]}")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main(pth_path: str, out_path: str) -> None:
    model = build_dpdd_single()
    params = load_params(Path(pth_path))
    missing, unexpected = model.load_state_dict(params, strict=True)
    assert not missing and not unexpected, (missing, unexpected)
    if any("skip_conv" in k for k in params):
        raise RuntimeError("Checkpoint appears to be dual-pixel (has skip_conv); refuse.")
    model.eval()

    # 128² probe is enough for dynamic H/W axes; 256² export previously AV'd on this host.
    dummy = torch.rand(1, 3, 128, 128)
    out_p = Path(out_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)

    torch.onnx.export(
        model,
        dummy,
        str(out_p),
        input_names=["input"],
        output_names=["output"],
        dynamic_axes={
            "input": {2: "height", 3: "width"},
            "output": {2: "height", 3: "width"},
        },
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
    )
    digest = sha256_file(out_p)
    print(f"exported {out_p}")
    print(f"bytes {out_p.stat().st_size}")
    print(f"sha256 {digest}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    main(sys.argv[1], sys.argv[2])
