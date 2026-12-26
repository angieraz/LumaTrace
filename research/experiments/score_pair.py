#!/usr/bin/env python3
"""Score one restored PNG against a pristine reference using the research toolkit.

Does not restore images. Does not import production LumaTrace code.
Prints one JSON object to stdout.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import lumatrace_research_tools as lrt  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="PSNR/SSIM of restored vs pristine reference")
    parser.add_argument("--ref", required=True, help="Pristine reference PNG (not the degraded input)")
    parser.add_argument("--restored", required=True, help="LumaTrace PNG export")
    args = parser.parse_args()

    ref_path = Path(args.ref)
    rest_path = Path(args.restored)
    if not ref_path.is_file():
        print(json.dumps({"ok": False, "error": f"reference not found: {ref_path}"}))
        return 2
    if not rest_path.is_file():
        print(json.dumps({"ok": False, "error": f"restored not found: {rest_path}"}))
        return 2

    try:
        r_arr, _, _ = lrt.load_image(ref_path)
        t_arr, _, _ = lrt.load_image(rest_path)
        r_rgb = lrt.rgb_view(r_arr)
        t_rgb = lrt.rgb_view(t_arr)
        if r_rgb.shape != t_rgb.shape:
            print(
                json.dumps(
                    {
                        "ok": False,
                        "error": (
                            f"incompatible_dimensions: reference {list(r_rgb.shape)} "
                            f"vs restored {list(t_rgb.shape)}"
                        ),
                        "reference_file": ref_path.name,
                        "restored_file": rest_path.name,
                    }
                )
            )
            return 2
        psnr = lrt.psnr_db(r_rgb, t_rgb)
        ssim = lrt.ssim_index(r_rgb, t_rgb)
        mse = float(np.mean((r_rgb.astype(np.float64) - t_rgb.astype(np.float64)) ** 2))
        photo = lrt.photometric_metrics(t_arr)
        print(
            json.dumps(
                {
                    "ok": True,
                    "reference_file": ref_path.name,
                    "restored_file": rest_path.name,
                    "width": int(t_rgb.shape[1]),
                    "height": int(t_rgb.shape[0]),
                    "psnr_db": None if math.isinf(psnr) else float(psnr),
                    "psnr_db_text": "inf" if math.isinf(psnr) else f"{psnr:.6f}",
                    "ssim": float(ssim),
                    "mse": mse,
                    "rms_contrast": photo["rms_contrast"],
                    "immerkaer_sigma": photo["immerkaer_sigma"],
                    "tenengrad": photo["tenengrad"],
                    "p5": photo["p5"],
                    "p95": photo["p95"],
                    "p5_p95_span": photo["p5_p95_span"],
                    "near_black_pct": photo["near_black_pct"],
                    "near_white_pct": photo["near_white_pct"],
                    "near_black_count": photo["near_black_count"],
                    "near_white_count": photo["near_white_count"],
                    "opaque_count": photo["opaque_count"],
                }
            )
        )
        return 0
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
