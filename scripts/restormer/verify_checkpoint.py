"""Verify official Restormer DPDD Single checkpoint identity and provenance fields."""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import torch

from restormer_arch import build_dpdd_single

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PTH = ROOT / "vendor" / "models" / "restormer-dpdd-single" / "single_image_defocus_deblurring.pth"

EXPECTED = {
    "filename": "single_image_defocus_deblurring.pth",
    "source_url": "https://github.com/swz30/Restormer/releases/download/v1.0/single_image_defocus_deblurring.pth",
    "release_tag": "v1.0",
    "bytes": 104700429,
    "sha256": "7dce451f33f8f5e0faf7c4e3996e5dcc1bd425ecd1ada99b0f9750e490fd4c9e",
    "n_tensors": 494,
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main(pth: Path) -> int:
    failures = []
    size = pth.stat().st_size
    digest = sha256_file(pth)
    print(f"file {pth}")
    print(f"bytes {size}")
    print(f"sha256 {digest}")

    if size != EXPECTED["bytes"]:
        failures.append(f"size {size} != {EXPECTED['bytes']}")
    if digest != EXPECTED["sha256"]:
        failures.append(f"sha256 mismatch")

    state = torch.load(pth, map_location="cpu", weights_only=False)
    if not isinstance(state, dict) or "params" not in state:
        failures.append(f"unexpected top-level: {type(state)} keys={getattr(state,'keys',lambda:[])()}")
        print("FAIL", failures)
        return 1

    params = state["params"]
    print(f"n_tensors {len(params)}")
    if len(params) != EXPECTED["n_tensors"]:
        failures.append(f"tensor count {len(params)}")

    if any("skip_conv" in k for k in params):
        failures.append("dual-pixel skip_conv present — wrong checkpoint")

    pe = params["patch_embed.proj.weight"]
    out = params["output.weight"]
    print(f"patch_embed {tuple(pe.shape)} output {tuple(out.shape)}")
    if tuple(pe.shape) != (48, 3, 3, 3):
        failures.append(f"patch_embed shape {tuple(pe.shape)}")
    if tuple(out.shape) != (3, 96, 3, 3):
        failures.append(f"output shape {tuple(out.shape)}")

    model = build_dpdd_single()
    missing, unexpected = model.load_state_dict(params, strict=True)
    if missing or unexpected:
        failures.append(f"strict load missing={missing} unexpected={unexpected}")
    else:
        print("strict load OK (DPDD Single config)")

    report = {
        "ok": not failures,
        "failures": failures,
        "expected": EXPECTED,
        "measured": {"bytes": size, "sha256": digest, "n_tensors": len(params)},
    }
    out_json = ROOT / "docs" / "research" / "restormer-dpdd" / "checkpoint-verify.json"
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if not failures else 1


if __name__ == "__main__":
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PTH
    sys.exit(main(path))
