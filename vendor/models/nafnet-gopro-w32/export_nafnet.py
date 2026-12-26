"""Export NAFNet-GoPro-width32 from official .pth to ONNX (opset 17, NCHW, fp32).

Usage:
  python scripts/nafnet/export_nafnet.py <path/to/NAFNet-GoPro-width32.pth> <out.onnx>
"""
from __future__ import annotations

import sys
from pathlib import Path

import torch

from nafnet_arch import build_gopro_width32


def load_params(pth_path: Path) -> dict:
    state = torch.load(pth_path, map_location="cpu", weights_only=False)
    if isinstance(state, dict) and "params" in state:
        return state["params"]
    if isinstance(state, dict) and "params_ema" in state:
        return state["params_ema"]
    if isinstance(state, dict) and all(hasattr(v, "shape") for v in state.values()):
        return state
    raise KeyError(f"Unrecognized checkpoint keys: {list(state.keys())[:20]}")


def main(pth_path: str, out_path: str) -> None:
    model = build_gopro_width32()
    params = load_params(Path(pth_path))
    missing, unexpected = model.load_state_dict(params, strict=True)
    assert not missing and not unexpected
    model.eval()

    dummy = torch.rand(1, 3, 256, 256)
    torch.onnx.export(
        model,
        dummy,
        out_path,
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
    print(f"exported {out_path}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    main(sys.argv[1], sys.argv[2])
