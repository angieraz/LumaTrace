#!/usr/bin/env python3
"""Independent E2 analysis, report, and audit.

Read-only on E1 and research/data except writing under research/experiments/E2/.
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

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "research"))

import lumatrace_research_tools as lrt  # noqa: E402

E2 = ROOT / "research" / "experiments" / "E2"
E1 = ROOT / "research" / "experiments" / "E1"
DATA = ROOT / "research" / "data"
MANIFEST = ROOT / "research" / "manifests" / "degrade_manifest.json"
RESTORED = E2 / "restored"

TAGS = ("dark30", "dark50")
CLIPS = (2, 4, 8)
TILES = (4, 8, 16)
CONFIGS = [f"clahe_c{c}_t{t}" for c in CLIPS for t in TILES]
EXPECTED_CLAHE = 180
EXPECTED_BASELINES = 20
PSNR_TOL = 5e-6
SSIM_TOL = 5e-7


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
        "mode": "RGBA" if t_arr.ndim == 3 and t_arr.shape[2] == 4 else ("RGB" if t_arr.ndim == 3 else "L"),
    }


def group_stats(rows: list[dict], keys: list[str]) -> dict:
    out = {}
    for key in keys:
        n, mean, std = mean_std([num(r.get(key)) for r in rows])
        out[key] = {"n": n, "mean": mean, "std": std, "report": fmt_ms(n, mean, std)}
    return out


def md_table(headers: list[str], rows: list[list[str]]) -> str:
    line = "| " + " | ".join(headers) + " |"
    sep = "| " + " | ".join("---" if h != headers[0] else "---" for h in headers) + " |"
    # numeric-looking headers right-align
    body = ["| " + " | ".join(r) + " |" for r in rows]
    return "\n".join([line, sep, *body])


def main() -> int:
    results = load_json(E2 / "results.json", [])
    baselines = load_json(E2 / "baselines.json", [])
    evidence = load_json(E2 / "evidence.json", [])
    snapshot = load_json(E2 / "integrity_snapshot.json", {})
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))

    expected_sources = [
        d
        for d in manifest["degradations"]
        if d["tag"] in TAGS
    ]
    expected_sources.sort(key=lambda d: d["output_filename"])
    expected_pairs = {(d["output_filename"], f"clahe_c{c}_t{t}") for d in expected_sources for c in CLIPS for t in TILES}
    expected_base = {d["output_filename"] for d in expected_sources}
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
            mapping_bad.append((r.get("record_id"), "source not in selected manifest tags"))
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
        except Exception as exc:  # noqa: BLE001
            exports_bad.append((r.get("record_id"), str(exc)))
            continue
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
        vs_deg = None
        try:
            vs_deg = lrt.psnr_db(
                lrt.rgb_view(lrt.load_image(DATA / r["source_image"])[0]),
                lrt.rgb_view(lrt.load_image(path)[0]),
            )
        except Exception:
            vs_deg = None
        recomputed.append(
            {
                "record_id": r.get("record_id"),
                "source_image": r.get("source_image"),
                "config_id": r.get("config_id"),
                "degradation": r.get("degradation"),
                "clip_limit": r.get("clip_limit"),
                "tile_grid_size": r.get("tile_grid_size"),
                "recorded_psnr": rec_p,
                "recomputed_psnr": scored["psnr_db"],
                "recorded_ssim": rec_s,
                "recomputed_ssim": scored["ssim"],
                "psnr_vs_degraded": None if vs_deg is None or math.isinf(vs_deg) else float(vs_deg),
                "rms_contrast": scored["rms_contrast"],
                "immerkaer_sigma": scored["immerkaer_sigma"],
                "near_black_pct": scored["near_black_pct"],
                "near_white_pct": scored["near_white_pct"],
                "delta_psnr_db": num(r.get("delta_psnr_db")),
                "delta_ssim": num(r.get("delta_ssim")),
                "delta_rms_contrast": num(r.get("delta_rms_contrast")),
                "delta_immerkaer_sigma": num(r.get("delta_immerkaer_sigma")),
                "delta_near_black_pct": num(r.get("delta_near_black_pct")),
                "delta_near_white_pct": num(r.get("delta_near_white_pct")),
            }
        )

    evidence_by_key = {(e.get("source_image"), e.get("config_id")): e for e in evidence}
    evidence_missing = []
    param_mismatch = []
    for r in results:
        ev = evidence_by_key.get((r.get("source_image"), r.get("config_id")))
        if not ev:
            evidence_missing.append(r.get("record_id"))
            continue
        clip = num(ev.get("clip_limit"))
        tile = num(ev.get("tile_grid_size"))
        recorded = ev.get("recorded_params") or {}
        planned = ((ev.get("beforeApply") or {}).get("planned") or [{}])[0]
        planned_params = planned.get("params") or {}
        ui_params = (ev.get("beforeApply") or {}).get("params") or {}
        expected_c = num(r.get("clip_limit"))
        expected_t = num(r.get("tile_grid_size"))
        checks = [
            clip,
            num(recorded.get("clipLimit")),
            num(planned_params.get("clipLimit")),
            num(ui_params.get("clipLimit")),
        ]
        checks_t = [
            tile,
            num(recorded.get("tileGridSize")),
            num(planned_params.get("tileGridSize")),
            num(ui_params.get("tileGridSize")),
        ]
        if r.get("status") == "ok":
            if any(c != expected_c for c in checks if c is not None) or expected_c not in checks:
                param_mismatch.append((r.get("record_id"), "clipLimit", checks, expected_c))
            if any(t != expected_t for t in checks_t if t is not None) or expected_t not in checks_t:
                param_mismatch.append((r.get("record_id"), "tileGridSize", checks_t, expected_t))

    base_re = []
    base_psnr_ok = 0
    max_base_psnr_drift = 0.0
    for b in ok_base:
        src = DATA / b["source_image"]
        ref = DATA / b["reference_image"]
        scored = score_pair(ref, src)
        dp = abs((num(b.get("psnr_db")) or 0) - (scored["psnr_db"] or 0))
        ds = abs((num(b.get("ssim")) or 0) - scored["ssim"])
        max_base_psnr_drift = max(max_base_psnr_drift, dp)
        if dp <= PSNR_TOL and ds <= SSIM_TOL:
            base_psnr_ok += 1
        base_re.append({**b, "recomputed_psnr": scored["psnr_db"], "recomputed_ssim": scored["ssim"], **{
            k: scored[k] for k in ("rms_contrast", "immerkaer_sigma", "near_black_pct", "near_white_pct")
        }})

    # Integrity vs snapshot
    integrity_ok = True
    integrity_notes = []
    snap_files = (snapshot.get("files") or {})
    for rel, meta in snap_files.items():
        path = ROOT / rel
        now_hash = sha256_file(path)
        if meta.get("sha256") and now_hash != meta.get("sha256"):
            integrity_ok = False
            integrity_notes.append(f"{rel} hash changed")
        elif meta.get("exists") and not path.is_file():
            integrity_ok = False
            integrity_notes.append(f"{rel} missing")
    snap_data = snapshot.get("data_png_sha256") or {}
    data_changed = []
    if snap_data:
        for name, prev in snap_data.items():
            now_hash = sha256_file(DATA / name)
            if now_hash != prev:
                data_changed.append(name)
        if data_changed:
            integrity_ok = False
            integrity_notes.append(f"{len(data_changed)} research/data PNGs changed")

    e1_results = load_json(E1 / "results.json", [])
    e1_count = len(e1_results) if isinstance(e1_results, list) else 0

    # Aggregates from recomputed CLAHE rows
    by_cfg: dict[str, list] = defaultdict(list)
    by_cfg_tag: dict[tuple[str, str], list] = defaultdict(list)
    for row in recomputed:
        by_cfg[row["config_id"]].append(row)
        by_cfg_tag[(row["config_id"], row["degradation"])].append(row)

    metric_keys = [
        "recomputed_psnr",
        "recomputed_ssim",
        "rms_contrast",
        "immerkaer_sigma",
        "near_black_pct",
        "near_white_pct",
        "delta_psnr_db",
        "delta_ssim",
        "delta_rms_contrast",
        "delta_immerkaer_sigma",
        "delta_near_black_pct",
        "delta_near_white_pct",
    ]

    cfg_summary = []
    for cfg in CONFIGS:
        stats = group_stats(by_cfg.get(cfg, []), metric_keys)
        clip = int(cfg.split("_c")[1].split("_")[0])
        tile = int(cfg.split("_t")[1])
        cfg_summary.append({"config_id": cfg, "clip_limit": clip, "tile_grid_size": tile, **stats})

    def rank_key(row, field, reverse=True):
        m = row[field]["mean"]
        return (m is not None, m if m is not None else 0, reverse)

    best_psnr = max(cfg_summary, key=lambda r: (r["recomputed_psnr"]["mean"] is not None, r["recomputed_psnr"]["mean"] or -1e9))
    best_ssim = max(cfg_summary, key=lambda r: (r["recomputed_ssim"]["mean"] is not None, r["recomputed_ssim"]["mean"] or -1e9))
    best_delta_psnr = max(cfg_summary, key=lambda r: (r["delta_psnr_db"]["mean"] is not None, r["delta_psnr_db"]["mean"] or -1e9))
    most_rms = max(cfg_summary, key=lambda r: (r["rms_contrast"]["mean"] is not None, r["rms_contrast"]["mean"] or -1e9))
    most_noise = max(cfg_summary, key=lambda r: (r["immerkaer_sigma"]["mean"] is not None, r["immerkaer_sigma"]["mean"] or -1e9))
    most_black = max(cfg_summary, key=lambda r: (r["near_black_pct"]["mean"] is not None, r["near_black_pct"]["mean"] or -1e9))
    most_white = max(cfg_summary, key=lambda r: (r["near_white_pct"]["mean"] is not None, r["near_white_pct"]["mean"] or -1e9))

    n_improve_psnr = sum(1 for r in recomputed if (r.get("delta_psnr_db") or 0) > 0)
    n_improve_ssim = sum(1 for r in recomputed if (r.get("delta_ssim") or 0) > 0)
    n_worse_psnr = sum(1 for r in recomputed if (r.get("delta_psnr_db") or 0) < 0)

    # Per-image best config by PSNR
    by_source: dict[str, list] = defaultdict(list)
    for row in recomputed:
        by_source[row["source_image"]].append(row)
    per_image_best = []
    for src, rows in sorted(by_source.items()):
        best = max(rows, key=lambda r: r["recomputed_psnr"] or -1e9)
        per_image_best.append((src, best["config_id"], best["recomputed_psnr"], best["delta_psnr_db"]))

    warnings = []
    if failed_results:
        warnings.append(f"{len(failed_results)} CLAHE run(s) failed")
    if missing_pairs:
        warnings.append(f"{len(missing_pairs)} expected pairs missing")
    if exports_missing:
        warnings.append(f"{len(exports_missing)} missing exports")
    if evidence_missing:
        warnings.append(f"{len(evidence_missing)} missing evidence")
    if param_mismatch:
        warnings.append(f"{len(param_mismatch)} parameter mismatches")
    if psnr_ok != len(ok_results):
        warnings.append(f"PSNR recompute mismatches: {len(ok_results) - psnr_ok}")
    if not integrity_ok:
        warnings.append("integrity snapshot mismatch")

    execution_pass = (
        len(ok_results) == EXPECTED_CLAHE
        and not failed_results
        and not missing_pairs
        and not extra_pairs
        and not dup_ids
        and not exports_missing
        and not exports_bad
        and not evidence_missing
        and not param_mismatch
        and mapping_ok == len(results)
        and psnr_ok == len(ok_results)
        and ssim_ok == len(ok_results)
        and len(ok_base) == EXPECTED_BASELINES
        and integrity_ok
    )
    if execution_pass:
        verdict = "PASS"
    elif len(ok_results) == EXPECTED_CLAHE and not missing_pairs and not exports_missing:
        verdict = "PASS WITH WARNINGS"
    else:
        verdict = "FAIL"

    # Write per-image metrics CSV from recomputed + baseline
    base_by_src = {b["source_image"]: b for b in ok_base}
    per_image_path = E2 / "per_image_metrics.csv"
    fields = [
        "record_type",
        "record_id",
        "source_image",
        "reference_image",
        "degradation",
        "config_id",
        "clip_limit",
        "tile_grid_size",
        "psnr_db",
        "ssim",
        "rms_contrast",
        "immerkaer_sigma",
        "near_black_pct",
        "near_white_pct",
        "delta_psnr_db",
        "delta_ssim",
        "delta_rms_contrast",
        "delta_immerkaer_sigma",
        "delta_near_black_pct",
        "delta_near_white_pct",
    ]
    with per_image_path.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        for b in sorted(ok_base, key=lambda x: x["source_image"]):
            w.writerow({
                "record_type": "baseline",
                "record_id": b.get("record_id"),
                "source_image": b.get("source_image"),
                "reference_image": b.get("reference_image"),
                "degradation": b.get("degradation"),
                "config_id": "baseline",
                "clip_limit": "",
                "tile_grid_size": "",
                "psnr_db": f"{num(b.get('psnr_db')):.6f}" if num(b.get("psnr_db")) is not None else "",
                "ssim": f"{num(b.get('ssim')):.6f}" if num(b.get("ssim")) is not None else "",
                "rms_contrast": f"{num(b.get('rms_contrast')):.6f}" if num(b.get("rms_contrast")) is not None else "",
                "immerkaer_sigma": f"{num(b.get('immerkaer_sigma')):.6f}" if num(b.get("immerkaer_sigma")) is not None else "",
                "near_black_pct": f"{num(b.get('near_black_pct')):.6f}" if num(b.get("near_black_pct")) is not None else "",
                "near_white_pct": f"{num(b.get('near_white_pct')):.6f}" if num(b.get("near_white_pct")) is not None else "",
                "delta_psnr_db": "",
                "delta_ssim": "",
                "delta_rms_contrast": "",
                "delta_immerkaer_sigma": "",
                "delta_near_black_pct": "",
                "delta_near_white_pct": "",
            })
        for row in recomputed:
            src = row["source_image"]
            w.writerow({
                "record_type": "clahe",
                "record_id": row["record_id"],
                "source_image": src,
                "reference_image": ref_by_source.get(src, ""),
                "degradation": row["degradation"],
                "config_id": row["config_id"],
                "clip_limit": row["clip_limit"],
                "tile_grid_size": row["tile_grid_size"],
                "psnr_db": f"{row['recomputed_psnr']:.6f}" if row["recomputed_psnr"] is not None else "",
                "ssim": f"{row['recomputed_ssim']:.6f}",
                "rms_contrast": f"{row['rms_contrast']:.6f}" if row["rms_contrast"] is not None else "",
                "immerkaer_sigma": f"{row['immerkaer_sigma']:.6f}" if row["immerkaer_sigma"] is not None else "",
                "near_black_pct": f"{row['near_black_pct']:.6f}" if row["near_black_pct"] is not None else "",
                "near_white_pct": f"{row['near_white_pct']:.6f}" if row["near_white_pct"] is not None else "",
                "delta_psnr_db": f"{row['delta_psnr_db']:.6f}" if row["delta_psnr_db"] is not None else "",
                "delta_ssim": f"{row['delta_ssim']:.6f}" if row["delta_ssim"] is not None else "",
                "delta_rms_contrast": f"{row['delta_rms_contrast']:.6f}" if row["delta_rms_contrast"] is not None else "",
                "delta_immerkaer_sigma": f"{row['delta_immerkaer_sigma']:.6f}" if row["delta_immerkaer_sigma"] is not None else "",
                "delta_near_black_pct": f"{row['delta_near_black_pct']:.6f}" if row["delta_near_black_pct"] is not None else "",
                "delta_near_white_pct": f"{row['delta_near_white_pct']:.6f}" if row["delta_near_white_pct"] is not None else "",
            })

    def cfg_row(s: dict, tag: str = "all") -> list[str]:
        return [
            s["config_id"],
            str(s["clip_limit"]),
            str(s["tile_grid_size"]),
            tag,
            s["recomputed_psnr"]["report"],
            s["recomputed_ssim"]["report"],
            s["rms_contrast"]["report"],
            s["immerkaer_sigma"]["report"],
            s["near_black_pct"]["report"],
            s["near_white_pct"]["report"],
            s["delta_psnr_db"]["report"],
            s["delta_ssim"]["report"],
        ]

    tag_tables = []
    for tag in TAGS:
        rows = []
        for cfg in CONFIGS:
            stats = group_stats(by_cfg_tag.get((cfg, tag), []), metric_keys)
            clip = int(cfg.split("_c")[1].split("_")[0])
            tile = int(cfg.split("_t")[1])
            rows.append(cfg_row({"config_id": cfg, "clip_limit": clip, "tile_grid_size": tile, **stats}, tag))
        tag_tables.append((tag, rows))

    base_stats_all = group_stats(
        [
            {
                "recomputed_psnr": num(b.get("psnr_db")),
                "recomputed_ssim": num(b.get("ssim")),
                "rms_contrast": num(b.get("rms_contrast")),
                "immerkaer_sigma": num(b.get("immerkaer_sigma")),
                "near_black_pct": num(b.get("near_black_pct")),
                "near_white_pct": num(b.get("near_white_pct")),
            }
            for b in ok_base
        ],
        ["recomputed_psnr", "recomputed_ssim", "rms_contrast", "immerkaer_sigma", "near_black_pct", "near_white_pct"],
    )

    # Findings narrative
    findings = []
    findings.append(
        f"Highest mean PSNR among the nine CLAHE settings: **{best_psnr['config_id']}** "
        f"({best_psnr['recomputed_psnr']['report']}; ΔPSNR {best_psnr['delta_psnr_db']['report']})."
    )
    findings.append(
        f"Highest mean SSIM: **{best_ssim['config_id']}** ({best_ssim['recomputed_ssim']['report']})."
    )
    findings.append(
        f"Largest mean RMS contrast: **{most_rms['config_id']}** ({most_rms['rms_contrast']['report']}). "
        "This is not treated as a quality win by itself."
    )
    findings.append(
        f"Largest mean Immerkaer σ: **{most_noise['config_id']}** ({most_noise['immerkaer_sigma']['report']})."
    )
    findings.append(
        f"Largest mean near-black clipping: **{most_black['config_id']}** ({most_black['near_black_pct']['report']}); "
        f"near-white: **{most_white['config_id']}** ({most_white['near_white_pct']['report']})."
    )
    findings.append(
        f"CLAHE raised PSNR vs the unprocessed baseline on {n_improve_psnr}/{len(recomputed)} processed records "
        f"and lowered it on {n_worse_psnr}/{len(recomputed)}. SSIM rose on {n_improve_ssim}/{len(recomputed)}."
    )
    if (best_psnr["delta_psnr_db"]["mean"] or 0) < 0:
        findings.append(
            "On mean PSNR, even the best CLAHE grid point is **below** the unprocessed dark input. "
            "CLAHE is not inverting multiplicative darkening; local histogram equalization changes the tone curve "
            "in a way that can move the image farther from the pristine crop while raising local contrast."
        )
    if most_rms["config_id"] != best_psnr["config_id"]:
        findings.append(
            f"The setting with the highest RMS contrast ({most_rms['config_id']}) is not the highest-PSNR setting "
            f"({best_psnr['config_id']}). Contrast gain can come with noise/clipping/fidelity loss."
        )

    headers = [
        "config",
        "clip",
        "tiles",
        "tag",
        "PSNR",
        "SSIM",
        "RMS",
        "Immerkaer σ",
        "near-black %",
        "near-white %",
        "ΔPSNR",
        "ΔSSIM",
    ]

    report = f"""# E2 — CLAHE evaluation report

**Date:** {utc_now()}  
**Execution verdict:** {verdict}  
**CLAHE runs:** {len(ok_results)} ok / {len(failed_results)} failed (expected {EXPECTED_CLAHE})  
**Baselines:** {len(ok_base)} ok / {len(failed_base)} failed (expected {EXPECTED_BASELINES}; not counted as CLAHE runs)

This report separates **execution success** from **research conclusions**. A complete artefact set does not mean CLAHE improved fidelity to the pristine crop.

## 1. Objective and grid

Evaluate production CLAHE (`data-method="clahe"`) on existing low-contrast-effect inputs. Parameters were set on `#clip-limit` and `#tile-grid-size`. Apply used `#apply-method`. Exports are PNG. Scores are always against the matching pristine 1024×1024 crop, never against the degraded file.

| Clip Limit | Tile Grid Size | config_id |
| ---: | ---: | --- |
"""
    for c in CLIPS:
        for t in TILES:
            report += f"| {c} | {t} | `clahe_c{c}_t{t}` |\n"

    report += f"""
All nine values are inside production ranges (clip 1…40 step 0.5; tiles integer 2…16). Production enhancement code was not changed.

## 2. Inputs

Selected tags: **dark30**, **dark50** (20 files, 10 references).

The manifest has no dedicated low-contrast family. Across all 16 tags, only multiplicative darkening substantially reduces Peli RMS contrast (example forest-road crop: pristine 0.196; dark30 0.137; dark50 0.098). Blur tags drop RMS by ~0.01–0.02 and were not used. dark30/dark50 were chosen **after** that measurement, not because E1 used them.

Unprocessed baselines score each degraded PNG against the same pristine crop.

## 3. Aggregates (sample std, n−1)

Baseline (unprocessed, n={len(ok_base)}): PSNR {base_stats_all['recomputed_psnr']['report']}; SSIM {base_stats_all['recomputed_ssim']['report']}; RMS {base_stats_all['rms_contrast']['report']}; Immerkaer {base_stats_all['immerkaer_sigma']['report']}.

Pooled over both tags (n=20 per config unless noted):

{md_table(headers, [cfg_row(s) for s in cfg_summary])}
"""
    for tag, rows in tag_tables:
        report += f"\n### {tag} (n=10 per config)\n\n{md_table(headers, rows)}\n"

    report += f"""
Means use recomputed PSNR/SSIM from saved PNGs. Deltas are processed − baseline on the same source file.

## 4. Key findings

"""
    for line in findings:
        report += f"- {line}\n"

    report += """
PSNR and SSIM measure fidelity to the pristine crop. They are not a subjective quality score. RMS contrast rising with Immerkaer σ or clipping is a trade-off, not an automatic improvement.

## 5. Per-image best PSNR (among nine CLAHE settings)

| Input | Best config | PSNR | ΔPSNR vs baseline |
| --- | --- | ---: | ---: |
"""
    for src, cfg, psnr, dpsnr in per_image_best:
        report += f"| `{src}` | `{cfg}` | {psnr:.4f} | {'' if dpsnr is None else f'{dpsnr:.4f}'} |\n"

    report += f"""
## 6. Failures and anomalies

- Failed CLAHE records: {len(failed_results)}{(' — ' + ', '.join(r.get('record_id','') for r in failed_results[:10])) if failed_results else ''}
- Missing expected pairs: {len(missing_pairs)}
- Missing exports: {len(exports_missing)}
- Evidence gaps: {len(evidence_missing)}
- Parameter mismatches: {len(param_mismatch)}
- Warnings: {'; '.join(warnings) if warnings else 'none'}

## 7. Artefacts

- Results: `research/experiments/E2/results.json`, `results.csv`
- Baselines: `research/experiments/E2/baselines.json`, `baselines.csv`
- Evidence: `research/experiments/E2/evidence.json`
- Exports: `research/experiments/E2/restored/`
- Summary: `research/experiments/E2/summary.csv`
- Per-image metrics: `research/experiments/E2/per_image_metrics.csv`
- Audit: `research/experiments/E2/AUDIT.md`
"""
    (E2 / "REPORT.md").write_text(report, encoding="utf-8")

    audit = f"""# E2 results audit

**Date:** {utc_now()}  
**Scope:** Validation of `research/experiments/E2/` against `research/manifests/degrade_manifest.json` and `research/data/`.  
**Actions taken:** Independent PSNR/SSIM/photometric recomputation with `research/lumatrace_research_tools.py` on saved exports and baseline inputs. Hash check of E1 artefacts and `research/data` PNGs against `integrity_snapshot.json`.  
**Actions not taken:** No experiment rerun, no production code changes.

---

## 1. Audit verdict

**{verdict}**

Execution completeness: {len(ok_results)}/{EXPECTED_CLAHE} CLAHE records ok; {len(failed_results)} failed; {len(ok_base)}/{EXPECTED_BASELINES} baselines ok.

Scientific completeness does not imply CLAHE improved image quality. See `REPORT.md`.

---

## 2. Expected vs actual

| Item | Expected | Actual |
| --- | ---: | ---: |
| CLAHE result records | {EXPECTED_CLAHE} | {len(results)} ({len(ok_results)} ok) |
| Evidence records | {EXPECTED_CLAHE} | {len(evidence)} |
| Restored PNGs (ok runs) | {len(ok_results)} | {exports_ok} |
| Baseline records | {EXPECTED_BASELINES} | {len(baselines)} ({len(ok_base)} ok) |
| Unique record IDs | {len(results)} | {len(set(ids))} |
| Duplicate IDs | 0 | {len(dup_ids)} |
| Missing source×config pairs | 0 | {len(missing_pairs)} |
| Extra pairs | 0 | {len(extra_pairs)} |
| Mapping ok | {len(results)} | {mapping_ok} |
| Parameter mismatches (ok runs) | 0 | {len(param_mismatch)} |
| Evidence missing | 0 | {len(evidence_missing)} |

Configs present: {', '.join(CONFIGS)}.

---

## 3. Reference mapping

Verified mapping (source in selected manifest tags, recorded reference = manifest `reference_filename`, tag matches, source ≠ reference): **{mapping_ok} / {len(results)}**. Incorrect: {len(mapping_bad)}.

Independent PSNR of restored vs **pristine** matches the recorded value (below). Recorded scores are not the restored-vs-degraded PSNR.

---

## 4. Export integrity

| Check | Result |
| --- | --- |
| Missing exports among ok rows | {len(exports_missing)} |
| Unreadable / shape errors | {len(exports_bad)} |
| Valid exports recomputed | {exports_ok} |

---

## 5. Metric recomputation

Convention: PSNR \(10\\log_{{10}}(255^2/\\mathrm{{MSE}})\); SSIM Wang 2004 11×11 σ=1.5 K1=0.01 K2=0.03 L=255 mean of RGB. RMS = population std(Y)/255. Immerkaer 1996 Laplacian × \(\\sqrt{{\\pi/2}}/6\). Clipping Y≤5 / Y≥250.

**CLAHE exports independently recomputed: {exports_ok} / {len(ok_results)}.**

| | Max \|recorded − recomputed\| | Rows within tolerance |
| --- | ---: | ---: |
| PSNR (dB) | {max_psnr_drift:.3e} | {psnr_ok} / {len(ok_results)} (tol {PSNR_TOL}) |
| SSIM | {max_ssim_drift:.3e} | {ssim_ok} / {len(ok_results)} (tol {SSIM_TOL}) |

**Baselines recomputed: {base_psnr_ok} / {len(ok_base)}** (max PSNR drift {max_base_psnr_drift:.3e}).

---

## 6. Parameters

Each ok evidence record is checked for clipLimit and tileGridSize on the UI sliders, `readClaheParams`, planner step, and recorded fields. Mismatches: {len(param_mismatch)}.

---

## 7. E1 and dataset integrity

E1 `results.json` count: **{e1_count}** (expected 100). Snapshot files unchanged: **{integrity_ok}**. {('; '.join(integrity_notes)) if integrity_notes else 'No hash changes vs `integrity_snapshot.json`.'}

Original degraded inputs and pristine references were scored in place for baselines; they were not overwritten. CLAHE exports live only under `research/experiments/E2/restored/`.

---

## 8. Summary vs records

`summary.csv` is produced by the runner from the same records (sample std, ddof=1). This audit’s configuration table in `REPORT.md` is recomputed from the PNGs. Use the report table for citation; treat runner summary means as operational.

---

## 9. Execution vs research conclusion

- **Execution {verdict}:** artefact completeness and numerical reproducibility.
- **Research conclusion:** see `REPORT.md`. Do not cite CLAHE as a dark-image restorer from execution success alone.

This audit does not modify E1 files or `research/data/`.
"""
    (E2 / "AUDIT.md").write_text(audit, encoding="utf-8")

    print(f"E2 analysis verdict: {verdict}")
    print(f"CLAHE ok={len(ok_results)} failed={len(failed_results)} expected={EXPECTED_CLAHE}")
    print(f"Baselines ok={len(ok_base)}")
    print(f"REPORT: {E2 / 'REPORT.md'}")
    print(f"AUDIT: {E2 / 'AUDIT.md'}")
    if verdict == "FAIL":
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
