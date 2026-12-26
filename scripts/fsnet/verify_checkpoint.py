"""Verify official FSNet GoPro motion checkpoint identity (Stage 7.3A).

Does not export ONNX, register a production method, or touch NAFNet/Restormer.
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import torch

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PKL = ROOT / "vendor" / "models" / "fsnet" / "gopro.pkl"
ARCH_DIR = Path(__file__).resolve().parent

EXPECTED = {
    "filename": "gopro.pkl",
    "task": "motion_deblurring",
    "dataset": "GoPro",
    "source_folder_url": "https://drive.google.com/drive/folders/1bZb9L660t4jL2wAqr23iTg6eyAnCuUBt?usp=sharing",
    "source_file_url": "https://drive.google.com/file/d/1UtkaS3uifxgwudXzvbtTSEsUZtJOmt2I/view",
    "drive_file_id": "1UtkaS3uifxgwudXzvbtTSEsUZtJOmt2I",
    "drive_path": "models/gopro.pkl",
    "repo": "https://github.com/c-yn/FSNet",
    "repo_commit": "07962e1c7929106b3e6b25be87c67e0a6e0c86cf",
    "bytes": 53531557,
    "sha256": "565efc0c9691efd28ac07a10f6540321e7b1db1301e940ee1306f59c156fa876",
    "n_tensors": 1012,
    "numel": 13278965,
    "intro_shape": [32, 3, 3, 3],
    "outro_shape": [3, 32, 3, 3],
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main(pkl: Path) -> int:
    sys.path.insert(0, str(ARCH_DIR.parent))
    from fsnet.FSNet import build_net  # noqa: WPS433 — package import so official relative imports work

    failures: list[str] = []
    size = pkl.stat().st_size
    digest = sha256_file(pkl)
    print(f"file {pkl}")
    print(f"bytes {size}")
    print(f"sha256 {digest}")

    if size != EXPECTED["bytes"]:
        failures.append(f"size {size} != {EXPECTED['bytes']}")
    if digest != EXPECTED["sha256"]:
        failures.append("sha256 mismatch")

    state = torch.load(pkl, map_location="cpu", weights_only=False)
    if not isinstance(state, dict) or "model" not in state:
        failures.append(f"unexpected top-level: {type(state)} keys={getattr(state, 'keys', lambda: [])()}")
        report = {"ok": False, "failures": failures, "expected": EXPECTED}
        _write_report(report)
        print("FAIL", failures)
        return 1

    params = state["model"]
    extra_keys = sorted(set(state.keys()) - {"model"})
    print(f"top_keys {sorted(state.keys())}")
    print(f"n_tensors {len(params)}")
    if extra_keys:
        print(f"extra_top_keys {extra_keys}")

    if len(params) != EXPECTED["n_tensors"]:
        failures.append(f"tensor count {len(params)}")

    numel = int(sum(v.numel() for v in params.values() if hasattr(v, "numel")))
    print(f"numel {numel}")
    if numel != EXPECTED["numel"]:
        failures.append(f"numel {numel}")

    intro = params.get("feat_extract.0.main.0.weight")
    outro = params.get("feat_extract.5.main.0.weight")
    if intro is None:
        failures.append("missing feat_extract.0.main.0.weight")
    else:
        print(f"intro {tuple(intro.shape)}")
        if list(intro.shape) != EXPECTED["intro_shape"]:
            failures.append(f"intro shape {tuple(intro.shape)}")
    if outro is None:
        failures.append("missing feat_extract.5.main.0.weight")
    else:
        print(f"outro {tuple(outro.shape)}")
        if list(outro.shape) != EXPECTED["outro_shape"]:
            failures.append(f"outro shape {tuple(outro.shape)}")

    if any("skip_conv" in k for k in params):
        failures.append("unexpected skip_conv — not FSNet motion")
    if not any(k.startswith("Encoder.0.layers.layers") for k in params):
        failures.append("missing Encoder.0 nested Unet keys")
    if "SCM2.main.4.weight" not in params:
        failures.append("missing SCM2 InstanceNorm affine weight")
    if not any(".dyna.ap." in k or k.endswith(".dyna.conv.weight") for k in params):
        if "Encoder.1.layers.15.dyna.conv.weight" not in params and not any(
            "dyna.conv.weight" in k for k in params
        ):
            failures.append("missing dynamic_filter conv weights")

    model = build_net()
    missing, unexpected = model.load_state_dict(params, strict=True)
    if missing or unexpected:
        failures.append(f"strict load missing={list(missing)} unexpected={list(unexpected)}")
    else:
        print("strict load OK (Motion_deblurring FSNet num_res=16, base_channel=32)")

    trainable = sum(p.numel() for p in model.parameters())
    print(f"nn_parameters {trainable}")

    report = {
        "ok": not failures,
        "failures": failures,
        "expected": EXPECTED,
        "measured": {
            "bytes": size,
            "sha256": digest,
            "n_tensors": len(params),
            "numel": numel,
            "nn_parameters": trainable,
            "top_keys": sorted(state.keys()),
        },
        "defocus_checkpoint": {
            "acquired": False,
            "reason": "No DPDD/defocus .pkl in official Drive models/. results/DPDD.zip is visual results, not weights. GitHub has no Defocus directory; issue #10 unanswered.",
        },
    }
    _write_report(report)
    print(json.dumps({k: report[k] for k in ("ok", "failures", "measured", "defocus_checkpoint")}, indent=2))
    return 0 if not failures else 1


def _write_report(report: dict) -> None:
    vendor = ROOT / "vendor" / "models" / "fsnet" / "verify.json"
    research = ROOT / "docs" / "research" / "fsnet" / "checkpoint-verify.json"
    vendor.parent.mkdir(parents=True, exist_ok=True)
    research.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(report, indent=2)
    vendor.write_text(text, encoding="utf-8")
    research.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PKL
    sys.exit(main(path))
