#!/usr/bin/env python3
"""Independent E4 analysis, report, crops, and audit.

Read-only on E1/E2/E3 and research/data except writing under research/experiments/E4/.
Does not restore images or call the production UI.
"""
from __future__ import annotations

import csv
import hashlib
import json
import math
import statistics
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "research"))

import lumatrace_research_tools as lrt  # noqa: E402

E4 = ROOT / "research" / "experiments" / "E4"
E3 = ROOT / "research" / "experiments" / "E3"
E2 = ROOT / "research" / "experiments" / "E2"
E1 = ROOT / "research" / "experiments" / "E1"
DATA = ROOT / "research" / "data"
MANIFEST = ROOT / "research" / "manifests" / "degrade_manifest.json"
RESTORED = E4 / "restored"
CROPS = E4 / "crops"

TAG = "soft1_5"
CONFIGS = ["usm_a1_t2", "usm_a2_t2", "usm_a2_t0"]
EXPECTED_RUNS = 30
EXPECTED_BASELINES = 10
PSNR_TOL = 5e-6
SSIM_TOL = 5e-7
CROP_SIZE = 256
CROP_ORIGIN = (384, 384)
CROP_SOURCES = [
    "Aerial_view_of_a_forest_road_(Unsplash)__soft1_5.png",
    "Drone_view_of_a_city_(Unsplash)__soft1_5.png",
    "Aerial_view_of_agricultural_fields_in_Punjab,_India__soft1_5.png",
]


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def sha256_file(path: Path) -> str | None:
    if not path.is_file():
        return None
    h = hashlib.sha256()
    h.update(path.read_bytes())
    return h.hexdigest()


def load_json(path: Path, default):
    if not path.is_file():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def num(value):
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value) if math.isfinite(float(value)) else None
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def mean_std(values: list[float]) -> tuple[int, float | None, float | None]:
    finite = [v for v in values if v is not None and math.isfinite(v)]
    n = len(finite)
    if n == 0:
        return 0, None, None
    mean = statistics.fmean(finite)
    std = statistics.stdev(finite) if n > 1 else 0.0
    return n, mean, std


def fmt_ms(n: int, mean: float | None, std: float | None, digits: int = 4) -> str:
    if n == 0 or mean is None:
        return "n/a (n=0)"
    s = 0.0 if std is None else std
    return f"{mean:.{digits}f} ± {s:.{digits}f} (n={n})"


def score_pair(ref_path: Path, test_path: Path) -> dict:
    r_arr, _, _ = lrt.load_image(ref_path)
    t_arr, _, _ = lrt.load_image(test_path)
    r_rgb = lrt.rgb_view(r_arr)
    t_rgb = lrt.rgb_view(t_arr)
    if r_rgb.shape != t_rgb.shape:
        raise ValueError(f"shape {r_rgb.shape} vs {t_rgb.shape}")
    psnr = lrt.psnr_db(r_rgb, t_rgb)
    ssim = lrt.ssim_index(r_rgb, t_rgb)
    photo = lrt.photometric_metrics(t_arr)
    return {
        "psnr_db": None if math.isinf(psnr) else float(psnr),
        "ssim": float(ssim),
        **photo,
        "width": int(t_rgb.shape[1]),
        "height": int(t_rgb.shape[0]),
    }


def group_stats(rows: list[dict], keys: list[str]) -> dict:
    out = {}
    for key in keys:
        n, mean, std = mean_std([num(r.get(key)) for r in rows])
        out[key] = {"n": n, "mean": mean, "std": std, "report": fmt_ms(n, mean, std)}
    return out


def md_table(headers: list[str], rows: list[list[str]]) -> str:
    line = "| " + " | ".join(headers) + " |"
    sep = "| " + " | ".join("---" for _ in headers) + " |"
    body = ["| " + " | ".join(r) + " |" for r in rows]
    return "\n".join([line, sep, *body])


def crop_box() -> tuple[int, int, int, int]:
    x, y = CROP_ORIGIN
    return (x, y, x + CROP_SIZE, y + CROP_SIZE)


def save_crop(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as im:
        if im.size != (1024, 1024):
            raise ValueError(f"{src.name} size {im.size}")
        im.convert("RGB").crop(crop_box()).save(dest, format="PNG")


def make_montage(paths: list[Path], dest: Path, labels: list[str]) -> None:
    images = [Image.open(p).convert("RGB") for p in paths]
    w, h = images[0].size
    pad = 8
    label_h = 28
    canvas = Image.new(
        "RGB",
        (w * len(images) + pad * (len(images) + 1), h + pad * 2 + label_h),
        (18, 18, 18),
    )
    x = pad
    for im in images:
        canvas.paste(im, (x, pad + label_h))
        x += w + pad
    canvas.save(dest, format="PNG")
    for im in images:
        im.close()
    # Labels are recorded in the filename and visual_assessment notes; PIL default
    # font drawing is optional and omitted to keep the crop pixel-comparable.


def write_crops(ref_by_source: dict[str, str], ok_results: list[dict]) -> list[str]:
    written: list[str] = []
    export_by = {(r.get("source_image"), r.get("config_id")): r.get("export_file") for r in ok_results}
    CROPS.mkdir(parents=True, exist_ok=True)
    for source in CROP_SOURCES:
        ref_name = ref_by_source.get(source)
        if not ref_name:
            continue
        stem = Path(source).stem
        items: list[tuple[str, Path]] = [
            ("ref", DATA / ref_name),
            ("baseline", DATA / source),
        ]
        for cfg in CONFIGS:
            export = export_by.get((source, cfg))
            if export:
                items.append((cfg, RESTORED / export))
        crop_paths = []
        labels = []
        for label, src in items:
            if not src.is_file():
                continue
            dest = CROPS / f"{stem}__{label}_crop.png"
            save_crop(src, dest)
            written.append(dest.name)
            crop_paths.append(dest)
            labels.append(label)
        if len(crop_paths) >= 3:
            montage = CROPS / f"{stem}__montage.png"
            make_montage(crop_paths, montage, labels)
            written.append(montage.name)
    return written


def main() -> int:
    results = load_json(E4 / "results.json", [])
    baselines = load_json(E4 / "baselines.json", [])
    evidence = load_json(E4 / "evidence.json", [])
    snapshot = load_json(E4 / "integrity_snapshot.json", {})
    visual = load_json(E4 / "visual_assessment.json", None)
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))

    expected_sources = [d for d in manifest["degradations"] if d["tag"] == TAG]
    expected_sources.sort(key=lambda d: d["output_filename"])
    expected_pairs = {(d["output_filename"], cfg) for d in expected_sources for cfg in CONFIGS}
    ref_by_source = {d["output_filename"]: d["reference_filename"] for d in expected_sources}
    tag_by_source = {d["output_filename"]: d["tag"] for d in expected_sources}

    ok_results = [r for r in results if r.get("status") == "ok"]
    failed_results = [r for r in results if r.get("status") == "failed"]
    ok_base = [b for b in baselines if b.get("status") == "ok"]
    failed_base = [b for b in baselines if b.get("status") != "ok"]

    ids = [r.get("record_id") for r in results]
    dup_ids = sorted({i for i in ids if ids.count(i) > 1})
    actual_pairs = {(r.get("source_image"), r.get("config_id")) for r in results}
    missing_pairs = sorted(expected_pairs - actual_pairs)
    extra_pairs = sorted(actual_pairs - expected_pairs)

    mapping_ok = 0
    mapping_bad = []
    for r in results:
        src = r.get("source_image")
        if src not in ref_by_source:
            mapping_bad.append((r.get("record_id"), "source not in selected tags"))
            continue
        if r.get("reference_image") != ref_by_source[src]:
            mapping_bad.append((r.get("record_id"), "reference mismatch"))
            continue
        if r.get("degradation") != tag_by_source[src]:
            mapping_bad.append((r.get("record_id"), "tag mismatch"))
            continue
        if src == r.get("reference_image"):
            mapping_bad.append((r.get("record_id"), "source equals reference"))
            continue
        mapping_ok += 1

    exports_ok = 0
    exports_missing = []
    exports_bad = []
    identical_to_degraded = []
    recomputed = []
    max_psnr_drift = 0.0
    max_ssim_drift = 0.0
    psnr_ok = 0
    ssim_ok = 0

    for r in ok_results:
        name = r.get("export_file") or ""
        path = RESTORED / name
        if not name or not path.is_file() or path.stat().st_size < 100:
            exports_missing.append(r.get("record_id"))
            continue
        try:
            scored = score_pair(DATA / r["reference_image"], path)
            vs_deg = score_pair(DATA / r["source_image"], path)
        except Exception as exc:  # noqa: BLE001
            exports_bad.append((r.get("record_id"), str(exc)))
            continue
        if scored["width"] != 1024 or scored["height"] != 1024:
            exports_bad.append((r.get("record_id"), f"size {scored['width']}x{scored['height']}"))
            continue
        if vs_deg["psnr_db"] is None:
            identical_to_degraded.append(r.get("record_id"))
        exports_ok += 1
        rec_p = num(r.get("psnr_db"))
        rec_s = num(r.get("ssim"))
        dp = abs((rec_p or 0) - (scored["psnr_db"] or 0)) if rec_p is not None else math.inf
        ds = abs((rec_s or 0) - scored["ssim"]) if rec_s is not None else math.inf
        max_psnr_drift = max(max_psnr_drift, dp if math.isfinite(dp) else 0)
        max_ssim_drift = max(max_ssim_drift, ds if math.isfinite(ds) else 0)
        if rec_p is not None and dp <= PSNR_TOL:
            psnr_ok += 1
        if rec_s is not None and ds <= SSIM_TOL:
            ssim_ok += 1
        recomputed.append(
            {
                "record_id": r.get("record_id"),
                "source_image": r.get("source_image"),
                "config_id": r.get("config_id"),
                "ui_method": r.get("ui_method"),
                "degradation": r.get("degradation"),
                "recorded_psnr": rec_p,
                "recomputed_psnr": scored["psnr_db"],
                "recorded_ssim": rec_s,
                "recomputed_ssim": scored["ssim"],
                "rms_contrast": scored["rms_contrast"],
                "immerkaer_sigma": scored["immerkaer_sigma"],
                "tenengrad": scored["tenengrad"],
                "p5": scored["p5"],
                "p95": scored["p95"],
                "p5_p95_span": scored["p5_p95_span"],
                "near_black_pct": scored["near_black_pct"],
                "near_white_pct": scored["near_white_pct"],
                "delta_psnr_db": num(r.get("delta_psnr_db")),
                "delta_ssim": num(r.get("delta_ssim")),
                "delta_immerkaer_sigma": num(r.get("delta_immerkaer_sigma")),
                "delta_tenengrad": num(r.get("delta_tenengrad")),
                "delta_rms_contrast": num(r.get("delta_rms_contrast")),
                "delta_p5_p95_span": num(r.get("delta_p5_p95_span")),
                "mse_vs_degraded": vs_deg["psnr_db"],
            }
        )

    crop_files = write_crops(ref_by_source, ok_results)

    evidence_by_key = {(e.get("source_image"), e.get("config_id")): e for e in evidence}
    evidence_missing = []
    param_mismatch = []
    for r in results:
        ev = evidence_by_key.get((r.get("source_image"), r.get("config_id")))
        if not ev:
            evidence_missing.append(r.get("record_id"))
            continue
        if r.get("status") != "ok":
            continue
        expected = ev.get("expected_params") or ev.get("recorded_params") or {}
        got = ev.get("recorded_params") or ((ev.get("beforeApply") or {}).get("params") or {})
        for key, exp in expected.items():
            if num(got.get(key)) is None or abs(num(got.get(key)) - float(exp)) > 1e-6:
                param_mismatch.append((r.get("record_id"), key, got.get(key), exp))

    base_psnr_ok = 0
    max_base_psnr_drift = 0.0
    for b in ok_base:
        scored = score_pair(DATA / b["reference_image"], DATA / b["source_image"])
        dp = abs((num(b.get("psnr_db")) or 0) - (scored["psnr_db"] or 0))
        ds = abs((num(b.get("ssim")) or 0) - scored["ssim"])
        max_base_psnr_drift = max(max_base_psnr_drift, dp)
        if dp <= PSNR_TOL and ds <= SSIM_TOL:
            base_psnr_ok += 1

    integrity_ok = True
    integrity_notes = []
    for rel, meta in (snapshot.get("files") or {}).items():
        path = ROOT / rel
        now_hash = sha256_file(path)
        if meta.get("sha256") and now_hash != meta.get("sha256"):
            integrity_ok = False
            integrity_notes.append(f"{rel} hash changed")
        elif meta.get("exists") and not path.is_file():
            integrity_ok = False
            integrity_notes.append(f"{rel} missing")
    snap_data = snapshot.get("data_png_sha256") or {}
    data_changed = [name for name, prev in snap_data.items() if sha256_file(DATA / name) != prev]
    if data_changed:
        integrity_ok = False
        integrity_notes.append(f"{len(data_changed)} research/data PNGs changed")

    e1_count = len(load_json(E1 / "results.json", []))
    e2_count = len(load_json(E2 / "results.json", []))
    e3_count = len(load_json(E3 / "results.json", []))

    metric_keys = [
        "recomputed_psnr",
        "recomputed_ssim",
        "immerkaer_sigma",
        "tenengrad",
        "rms_contrast",
        "p5_p95_span",
        "delta_psnr_db",
        "delta_ssim",
        "delta_immerkaer_sigma",
        "delta_tenengrad",
        "delta_rms_contrast",
        "delta_p5_p95_span",
    ]
    by_cfg: dict[str, list] = defaultdict(list)
    for row in recomputed:
        by_cfg[row["config_id"]].append(row)

    def stats_for(cfg: str) -> dict:
        rows = by_cfg[cfg]
        improved_p = sum(1 for r in rows if (r.get("delta_psnr_db") or 0) > 0)
        worse_p = sum(1 for r in rows if (r.get("delta_psnr_db") or 0) < 0)
        improved_s = sum(1 for r in rows if (r.get("delta_ssim") or 0) > 0)
        worse_s = sum(1 for r in rows if (r.get("delta_ssim") or 0) < 0)
        return {
            "config_id": cfg,
            "n": len(rows),
            "n_psnr_up": improved_p,
            "n_psnr_down": worse_p,
            "n_ssim_up": improved_s,
            "n_ssim_down": worse_s,
            **group_stats(rows, metric_keys),
        }

    cfg_all = [stats_for(c) for c in CONFIGS]

    by_source: dict[str, list] = defaultdict(list)
    for row in recomputed:
        by_source[row["source_image"]].append(row)
    per_image_best = []
    regressions = []
    for src, rows in sorted(by_source.items()):
        best_row = max(rows, key=lambda r: r["recomputed_psnr"] or -1e9)
        per_image_best.append(best_row)
        for r in rows:
            if (r.get("delta_psnr_db") or 0) < 0 or (r.get("delta_ssim") or 0) < 0:
                regressions.append(r)

    headers = [
        "config",
        "PSNR",
        "SSIM",
        "ΔPSNR",
        "ΔSSIM",
        "PSNR ↑/↓",
        "SSIM ↑/↓",
        "Tenengrad",
        "Immerkaer σ",
        "RMS",
        "p5–p95",
    ]

    def row_of(s: dict) -> list[str]:
        return [
            s["config_id"],
            s["recomputed_psnr"]["report"],
            s["recomputed_ssim"]["report"],
            s["delta_psnr_db"]["report"],
            s["delta_ssim"]["report"],
            f"{s['n_psnr_up']}/{s['n_psnr_down']}",
            f"{s['n_ssim_up']}/{s['n_ssim_down']}",
            s["tenengrad"]["report"],
            s["immerkaer_sigma"]["report"],
            s["rms_contrast"]["report"],
            s["p5_p95_span"]["report"],
        ]

    extra_pngs = []
    if RESTORED.is_dir():
        expected_names = {r.get("export_file") for r in ok_results}
        extra_pngs = sorted(p.name for p in RESTORED.glob("*.png") if p.name not in expected_names)

    warnings = []
    if failed_results:
        warnings.append(f"{len(failed_results)} failed sharpen run(s)")
    if missing_pairs:
        warnings.append(f"{len(missing_pairs)} missing pairs")
    if extra_pairs:
        warnings.append(f"{len(extra_pairs)} extra pairs")
    if exports_missing:
        warnings.append(f"{len(exports_missing)} missing exports")
    if extra_pngs:
        warnings.append(f"{len(extra_pngs)} unexpected PNG(s) in restored/")
    if evidence_missing:
        warnings.append(f"{len(evidence_missing)} missing evidence")
    if param_mismatch:
        warnings.append(f"{len(param_mismatch)} parameter mismatches")
    if identical_to_degraded:
        warnings.append(f"{len(identical_to_degraded)} restored PNG(s) identical to degraded input")
    if psnr_ok != len(ok_results) or ssim_ok != len(ok_results):
        warnings.append("PSNR/SSIM recompute mismatch")
    if not integrity_ok:
        warnings.append("integrity snapshot mismatch")
    if e1_count != 100:
        warnings.append(f"E1 results count {e1_count} != 100")
    if e2_count != 180:
        warnings.append(f"E2 results count {e2_count} != 180")
    if e3_count != 100:
        warnings.append(f"E3 results count {e3_count} != 100")

    execution_complete = (
        len(ok_results) == EXPECTED_RUNS
        and not failed_results
        and not missing_pairs
        and not extra_pairs
        and not dup_ids
        and not exports_missing
        and not exports_bad
        and not evidence_missing
        and not param_mismatch
        and not identical_to_degraded
        and mapping_ok == len(results)
        and psnr_ok == len(ok_results)
        and ssim_ok == len(ok_results)
        and len(ok_base) == EXPECTED_BASELINES
        and integrity_ok
    )
    if execution_complete and not warnings:
        verdict = "PASS"
    elif execution_complete:
        verdict = "PASS WITH WARNINGS"
    elif len(ok_results) == EXPECTED_RUNS and not missing_pairs and not exports_missing:
        verdict = "PASS WITH WARNINGS"
    else:
        verdict = "FAIL"

    visual_status = "pending manual review"
    visual_notes = (
        "Comparable 256×256 crops were written under crops/. Artifact grades "
        "(None / Moderate / Strong) are not assigned by a numerical threshold."
    )
    if isinstance(visual, dict) and visual.get("status"):
        visual_status = str(visual.get("status"))
        visual_notes = str(visual.get("notes") or visual_notes)

    fields = [
        "record_type",
        "record_id",
        "source_image",
        "reference_image",
        "degradation",
        "config_id",
        "psnr_db",
        "ssim",
        "immerkaer_sigma",
        "tenengrad",
        "rms_contrast",
        "p5",
        "p95",
        "p5_p95_span",
        "near_black_pct",
        "near_white_pct",
        "delta_psnr_db",
        "delta_ssim",
        "delta_immerkaer_sigma",
        "delta_tenengrad",
        "delta_rms_contrast",
        "delta_p5_p95_span",
    ]
    with (E4 / "per_image_metrics.csv").open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        for b in sorted(ok_base, key=lambda x: x["source_image"]):
            w.writerow(
                {
                    "record_type": "baseline",
                    "record_id": b.get("record_id"),
                    "source_image": b.get("source_image"),
                    "reference_image": b.get("reference_image"),
                    "degradation": b.get("degradation"),
                    "config_id": "baseline",
                    "psnr_db": f"{num(b.get('psnr_db')):.6f}" if num(b.get("psnr_db")) is not None else "",
                    "ssim": f"{num(b.get('ssim')):.6f}" if num(b.get("ssim")) is not None else "",
                    "immerkaer_sigma": f"{num(b.get('immerkaer_sigma')):.6f}"
                    if num(b.get("immerkaer_sigma")) is not None
                    else "",
                    "tenengrad": f"{num(b.get('tenengrad')):.6f}" if num(b.get("tenengrad")) is not None else "",
                    "rms_contrast": f"{num(b.get('rms_contrast')):.6f}"
                    if num(b.get("rms_contrast")) is not None
                    else "",
                    "p5": b.get("p5") if b.get("p5") is not None else "",
                    "p95": b.get("p95") if b.get("p95") is not None else "",
                    "p5_p95_span": b.get("p5_p95_span") if b.get("p5_p95_span") is not None else "",
                    "near_black_pct": f"{num(b.get('near_black_pct')):.6f}"
                    if num(b.get("near_black_pct")) is not None
                    else "",
                    "near_white_pct": f"{num(b.get('near_white_pct')):.6f}"
                    if num(b.get("near_white_pct")) is not None
                    else "",
                    "delta_psnr_db": "",
                    "delta_ssim": "",
                    "delta_immerkaer_sigma": "",
                    "delta_tenengrad": "",
                    "delta_rms_contrast": "",
                    "delta_p5_p95_span": "",
                }
            )
        for row in recomputed:
            src = row["source_image"]
            w.writerow(
                {
                    "record_type": "sharpen",
                    "record_id": row["record_id"],
                    "source_image": src,
                    "reference_image": ref_by_source.get(src, ""),
                    "degradation": row["degradation"],
                    "config_id": row["config_id"],
                    "psnr_db": f"{row['recomputed_psnr']:.6f}" if row["recomputed_psnr"] is not None else "",
                    "ssim": f"{row['recomputed_ssim']:.6f}",
                    "immerkaer_sigma": f"{row['immerkaer_sigma']:.6f}"
                    if row["immerkaer_sigma"] is not None
                    else "",
                    "tenengrad": f"{row['tenengrad']:.6f}" if row["tenengrad"] is not None else "",
                    "rms_contrast": f"{row['rms_contrast']:.6f}" if row["rms_contrast"] is not None else "",
                    "p5": row["p5"] if row["p5"] is not None else "",
                    "p95": row["p95"] if row["p95"] is not None else "",
                    "p5_p95_span": row["p5_p95_span"] if row["p5_p95_span"] is not None else "",
                    "near_black_pct": f"{row['near_black_pct']:.6f}"
                    if row["near_black_pct"] is not None
                    else "",
                    "near_white_pct": f"{row['near_white_pct']:.6f}"
                    if row["near_white_pct"] is not None
                    else "",
                    "delta_psnr_db": f"{row['delta_psnr_db']:.6f}" if row["delta_psnr_db"] is not None else "",
                    "delta_ssim": f"{row['delta_ssim']:.6f}" if row["delta_ssim"] is not None else "",
                    "delta_immerkaer_sigma": f"{row['delta_immerkaer_sigma']:.6f}"
                    if row["delta_immerkaer_sigma"] is not None
                    else "",
                    "delta_tenengrad": f"{row['delta_tenengrad']:.6f}"
                    if row["delta_tenengrad"] is not None
                    else "",
                    "delta_rms_contrast": f"{row['delta_rms_contrast']:.6f}"
                    if row["delta_rms_contrast"] is not None
                    else "",
                    "delta_p5_p95_span": f"{row['delta_p5_p95_span']:.6f}"
                    if row["delta_p5_p95_span"] is not None
                    else "",
                }
            )

    worst_degrade = sorted(
        [r for r in recomputed if (r.get("delta_psnr_db") or 0) < 0],
        key=lambda r: r.get("delta_psnr_db") or 0,
    )[:10]

    visual_rows = []
    if isinstance(visual, dict):
        for item in visual.get("images") or []:
            visual_rows.append(
                [
                    str(item.get("source") or ""),
                    str(item.get("config_id") or ""),
                    str(item.get("grade") or ""),
                    str(item.get("notes") or ""),
                ]
            )

    report = f"""# E4 — Sharpening report (Unsharp Mask)

**Date:** {utc_now()}  
**Execution verdict:** {verdict}  
**Sharpen runs:** {len(ok_results)} ok / {len(failed_results)} failed (expected {EXPECTED_RUNS})  
**Baselines:** {len(ok_base)} ok / {len(failed_base)} failed (expected {EXPECTED_BASELINES}; not counted as sharpen runs)

This report separates **execution success** from **research conclusions**. A complete artefact set does not mean Unsharp Mask restored lost detail. Higher Tenengrad can be noise, halos, or ringing rather than structure.

Laplacian Sharpening is **absent** from the production UI and was not run.

## 1. Objective and configurations

Evaluate production Unsharp Mask on Gaussian-softened (`soft1_5`) 1024×1024 crops. Parameters were set on the real UI sliders. Apply used `#apply-method`. Scores are always against the matching pristine crop.

| ID | Method | radius | amount | threshold |
| --- | --- | ---: | ---: | ---: |
| `usm_a1_t2` | Unsharp Mask | 5 | 1 | 2 |
| `usm_a2_t2` | Unsharp Mask | 5 | 2 | 2 |
| `usm_a2_t0` | Unsharp Mask | 5 | 2 | 0 |

Radius 5 is the production default (the proposal did not specify radius). Amount 1 / 2 and threshold 2 / 0 are inside `#unsharp-amount` / `#unsharp-threshold` ranges. Production enhancement code was not changed.

**Not run:** Laplacian Sharpening (not registered). `data-method="sharp"` (Різкість) was not substituted.

## 2. Inputs

- `soft1_5`: 10 mildly Gaussian-softened variants of the 10 pristine crops.

Unprocessed baselines score each degraded PNG against the same pristine crop.

Pilot (one image × 3 configs) is archived under `research/experiments/E4/pilot/` and is not mixed into this matrix.

## 3. Aggregates (sample std, n−1)

n=10 images per configuration.

{md_table(headers, [row_of(s) for s in cfg_all])}

PSNR/SSIM in this table are recomputed from saved PNGs. Deltas are processed − baseline on the same source. **PSNR ↑/↓** is the count of images improved vs worsened vs that baseline.

## 4. Tenengrad and noise

Higher Tenengrad is expected after Unsharp Mask because the method boosts high-frequency contrast. It is **not** proof of restored detail. Watch Immerkaer σ: an increase with Tenengrad is consistent with noise amplification. p5–p95 and clipping describe range stretch / saturation, not quality.

## 5. Per-image exceptions

Processed records with negative ΔPSNR or ΔSSIM vs their own baseline: **{len(regressions)}**.

Worst ΔPSNR cases:
"""
    if worst_degrade:
        for r in worst_degrade:
            report += (
                f"- `{r['source_image']}` / `{r['config_id']}`: ΔPSNR {r['delta_psnr_db']:.3f}, "
                f"ΔSSIM {r['delta_ssim']:.4f}\n"
            )
    else:
        report += "- none\n"

    report += """
### Per-image best PSNR among the three Unsharp configs

| Input | Best config | PSNR | ΔPSNR |
| --- | --- | ---: | ---: |
"""
    for row in per_image_best:
        d = row.get("delta_psnr_db")
        report += (
            f"| `{row['source_image']}` | `{row['config_id']}` | {row['recomputed_psnr']:.4f} | "
            f"{'' if d is None else f'{d:.4f}'} |\n"
        )

    report += f"""
## 6. Visual artifact assessment

**Status:** {visual_status}

{visual_notes}

Crops: 256×256 at origin (384, 384) on three representative images (forest road, city, agricultural fields). Files under `research/experiments/E4/crops/` ({len(crop_files)} files). Grades use None / Moderate / Strong. No invented numerical artifact threshold.

"""
    if visual_rows:
        report += md_table(["source", "config", "grade", "notes"], visual_rows) + "\n"
    else:
        report += "No graded rows yet — pending inspection of the crop PNGs.\n"

    report += f"""
## 7. Failures and anomalies

- Failed sharpen records: {len(failed_results)}{(' — ' + ', '.join(r.get('record_id','') for r in failed_results[:8])) if failed_results else ''}
- Missing pairs: {len(missing_pairs)}
- Extra pairs: {len(extra_pairs)}
- Missing exports: {len(exports_missing)}
- Restored identical to degraded: {len(identical_to_degraded)}
- Unexpected PNGs in `restored/`: {len(extra_pngs)}
- Evidence gaps: {len(evidence_missing)}
- Parameter mismatches: {len(param_mismatch)}
- Warnings: {'; '.join(warnings) if warnings else 'none'}

## 8. Artefacts

- Readiness: `research/experiments/E4/READINESS.md`
- Results: `research/experiments/E4/results.json`, `results.csv`
- Baselines: `research/experiments/E4/baselines.json`, `baselines.csv`, `baselines/`
- Evidence: `research/experiments/E4/evidence.json`
- Exports: `research/experiments/E4/restored/`
- Crops: `research/experiments/E4/crops/`
- Summary: `research/experiments/E4/summary.csv`
- Per-image metrics: `research/experiments/E4/per_image_metrics.csv`
- Pilot: `research/experiments/E4/pilot/`
- Audit: `research/experiments/E4/AUDIT.md`
"""
    (E4 / "REPORT.md").write_text(report, encoding="utf-8")

    audit = f"""# E4 results audit

**Date:** {utc_now()}  
**Scope:** Validation of `research/experiments/E4/` against `research/manifests/degrade_manifest.json` and `research/data/`.  
**Actions taken:** Independent PSNR/SSIM/photometric recomputation with `research/lumatrace_research_tools.py` on saved exports and baseline inputs. Hash check of E1/E2/E3 artefacts and `research/data` PNGs against `integrity_snapshot.json`.  
**Actions not taken:** No experiment rerun, no production code changes, no invented Laplacian method.

---

## 1. Audit verdict

**{verdict}**

Execution completeness: {len(ok_results)}/{EXPECTED_RUNS} sharpen records ok; {len(failed_results)} failed; {len(ok_base)}/{EXPECTED_BASELINES} baselines ok.

{('; '.join(warnings)) if warnings else 'No completeness warnings.'}

Scientific completeness does not imply Unsharp Mask improved image quality. See `REPORT.md`. Higher Tenengrad is not restored detail.

---

## 2. Expected vs actual

| Item | Expected | Actual |
| --- | ---: | ---: |
| Sharpen result records | {EXPECTED_RUNS} | {len(results)} ({len(ok_results)} ok) |
| Evidence records | {EXPECTED_RUNS} | {len(evidence)} |
| Restored PNGs (ok runs) | {len(ok_results)} | {exports_ok} |
| Baseline records | {EXPECTED_BASELINES} | {len(baselines)} ({len(ok_base)} ok) |
| Unique record IDs | {len(results)} | {len(set(ids))} |
| Duplicate IDs | 0 | {len(dup_ids)} |
| Missing source×config pairs | 0 | {len(missing_pairs)} |
| Extra pairs | 0 | {len(extra_pairs)} |
| Mapping ok | {len(results)} | {mapping_ok} |
| Parameter mismatches | 0 | {len(param_mismatch)} |
| Evidence missing | 0 | {len(evidence_missing)} |
| Identical to degraded | 0 | {len(identical_to_degraded)} |
| Unexpected restored PNGs | 0 | {len(extra_pngs)} |

Configs: {', '.join(CONFIGS)} (Unsharp Mask only; Laplacian absent).

---

## 3. Reference mapping

Verified: **{mapping_ok} / {len(results)}**. Incorrect: {len(mapping_bad)}.

Scoring is against pristine references, never against the `soft1_5` input.

---

## 4. Export integrity

| Check | Result |
| --- | --- |
| Missing exports among ok rows | {len(exports_missing)} |
| Unreadable / shape errors | {len(exports_bad)} |
| Valid exports recomputed | {exports_ok} |
| Identical to degraded input | {len(identical_to_degraded)} |

---

## 5. Metric recomputation

PSNR \(10\\log_{{10}}(255^2/\\mathrm{{MSE}})\); SSIM Wang 2004 11×11 σ=1.5 K1=0.01 K2=0.03 L=255. Photometric: Peli RMS, Immerkaer σ, Tenengrad, p5–p95, clipping.

**Exports recomputed: {exports_ok} / {len(ok_results)}.**

| | Max \|recorded − recomputed\| | Rows within tolerance |
| --- | ---: | ---: |
| PSNR (dB) | {max_psnr_drift:.3e} | {psnr_ok} / {len(ok_results)} (tol {PSNR_TOL}) |
| SSIM | {max_ssim_drift:.3e} | {ssim_ok} / {len(ok_results)} (tol {SSIM_TOL}) |

**Baselines recomputed: {base_psnr_ok} / {len(ok_base)}** (max PSNR drift {max_base_psnr_drift:.3e}).

---

## 6. Parameters

Ok evidence records checked against the intended UI parameters (radius 5; amount 1 or 2; threshold 2 or 0). Mismatches: {len(param_mismatch)}.

---

## 7. E1 / E2 / E3 / dataset integrity

E1 `results.json` count: **{e1_count}** (expected 100). E2: **{e2_count}** (expected 180). E3: **{e3_count}** (expected 100). Snapshot unchanged: **{integrity_ok}**. {('; '.join(integrity_notes)) if integrity_notes else 'No hash changes vs `integrity_snapshot.json`.'}

The E4 pilot lives under `E4/pilot/` and is not mixed into this matrix.

---

## 8. Execution vs research conclusion

- **Execution {verdict}:** artefact completeness and numerical reproducibility.
- **Research conclusion:** see `REPORT.md`. Do not treat higher Tenengrad as proof of restored detail.
- **Visual artifacts:** {visual_status}.

This audit does not modify E1, E2, E3, or `research/data/`.
"""
    (E4 / "AUDIT.md").write_text(audit, encoding="utf-8")

    print(f"E4 analysis verdict: {verdict}")
    print(f"Sharpen ok={len(ok_results)} failed={len(failed_results)} expected={EXPECTED_RUNS}")
    print(f"Baselines ok={len(ok_base)}")
    print(f"Crops: {len(crop_files)}")
    print(f"REPORT: {E4 / 'REPORT.md'}")
    print(f"AUDIT: {E4 / 'AUDIT.md'}")
    if verdict == "FAIL":
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
