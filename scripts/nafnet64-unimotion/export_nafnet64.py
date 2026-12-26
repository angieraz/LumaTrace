"""Isolated export: UniMotionDeblur NAFNet-64 .pth -> ONNX opset 17.

Usage:
  python scripts/nafnet64-unimotion/export_nafnet64.py <uniMotionDeblur.pth> <out.onnx>
"""
from __future__ import annotations

import sys
from pathlib import Path

import torch

from nafnet_arch import build_width64


def remap_unimotion_keys(params: dict) -> dict:
    """UniMotionDeblur NAFNet64 uses decoder{i}.* instead of megvii decoders.{i}.*."""
    out = {}
    for k, v in params.items():
        nk = k
        for i in range(8):
            prefix = f"decoder{i}."
            if nk.startswith(prefix):
                nk = f"decoders.{i}." + nk[len(prefix) :]
                break
        out[nk] = v
    return out


def load_params(pth_path: Path) -> dict:
    state = torch.load(pth_path, map_location="cpu", weights_only=False)
    if isinstance(state, dict) and "params_ema" in state:
        params = state["params_ema"]
    elif isinstance(state, dict) and "params" in state:
        params = state["params"]
    elif isinstance(state, dict) and all(hasattr(v, "shape") for v in state.values()):
        params = state
    else:
        raise KeyError(f"Unrecognized checkpoint keys: {list(state.keys())[:20]}")
    if any(k.startswith("decoder0.") for k in params):
        params = remap_unimotion_keys(params)
    return params


def main(pth_path: str, out_path: str) -> None:
    model = build_width64()
    params = load_params(Path(pth_path))
    missing, unexpected = model.load_state_dict(params, strict=True)
    assert not missing and not unexpected, (missing, unexpected)
    model.eval()
    n_params = sum(p.numel() for p in model.parameters())
    print(f"loaded width64 params={n_params}")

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
