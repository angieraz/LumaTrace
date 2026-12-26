#!/usr/bin/env python3
"""Bicubic-upscale one PNG with the research toolkit kernel.

Skips the destination when it already exists so a resume does not overwrite it.
Does not call LumaTrace or modify the source.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import lumatrace_research_tools as lrt  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Bicubic-upscale one research PNG")
    parser.add_argument("--src", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--scale", type=int, default=4)
    args = parser.parse_args()
    src = Path(args.src)
    out = Path(args.out)
    scale = int(args.scale)
    if scale < 2:
        print(json.dumps({"ok": False, "error": "scale must be >= 2"}))
        return 2
    if not src.is_file():
        print(json.dumps({"ok": False, "error": f"missing source {src}"}))
        return 2
    if out.is_file() and out.stat().st_size > 100:
        with Image.open(out) as im:
            w, h = im.size
        print(
            json.dumps(
                {
                    "ok": True,
                    "skipped": True,
                    "output": out.name,
                    "width": w,
                    "height": h,
                }
            )
        )
        return 0

    arr, _, _ = lrt.load_image(src)
    rgb, alpha = lrt.split_alpha(arr)
    h, w = rgb.shape[:2]
    out_w, out_h = w * scale, h * scale
    rgb_im = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode="L" if rgb.ndim == 2 else "RGB")
    up = np.array(rgb_im.resize((out_w, out_h), resample=lrt.RESAMPLE_BICUBIC))
    a_up = None
    if alpha is not None:
        a_up = np.array(Image.fromarray(alpha, mode="L").resize((out_w, out_h), resample=lrt.RESAMPLE_BICUBIC))
    out.parent.mkdir(parents=True, exist_ok=True)
    lrt.save_png(out, lrt.merge_alpha(up, a_up))
    print(
        json.dumps(
            {
                "ok": True,
                "skipped": False,
                "output": out.name,
                "width": out_w,
                "height": out_h,
                "scale": scale,
                "kernel": "Pillow BICUBIC",
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
