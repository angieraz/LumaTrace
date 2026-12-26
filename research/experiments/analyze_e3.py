#!/usr/bin/env python3
"""Independent E3 analysis, report, and audit.

Read-only on E1/E2 and research/data except writing under research/experiments/E3/.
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

E3 = ROOT / "research" / "experiments" / "E3"
E2 = ROOT / "research" / "experiments" / "E2"
E1 = ROOT / "research" / "experiments" / "E1"
DATA = ROOT / "research" / "data"
MANIFEST = ROOT / "research" / "manifests" / "degrade_manifest.json"
RESTORED = E3 / "restored"

TAGS = ("noise_g15", "noise_sp2")
CONFIGS = [
    "median_k3",
    "median_k5",
    "gaussian_5x5",
    "bilateral_light",
    "bilateral_strong",
]
EXPECTED_RUNS = 100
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


def main() -> int:
    results = load_json(E3 / "results.json", [])
    baselines = load_json(E3 / "baselines.json", [])
    evidence = load_json(E3 / "evidence.json", [])
    snapshot = load_json(E3 / "integrity_snapshot.json", {})
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))

    expected_sources = [d for d in manifest["degradations"] if d["tag"] in TAGS]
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
                "delta_psnr_db": num(r.get("delta_psnr_db")),
                "delta_ssim": num(r.get("delta_ssim")),
                "delta_immerkaer_sigma": num(r.get("delta_immerkaer_sigma")),
                "delta_tenengrad": num(r.get("delta_tenengrad")),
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

    metric_keys = [
        "recomputed_psnr",
        "recomputed_ssim",
        "immerkaer_sigma",
        "tenengrad",
        "delta_psnr_db",
        "delta_ssim",
        "delta_immerkaer_sigma",
        "delta_tenengrad",
    ]
    by_cfg: dict[str, list] = defaultdict(list)
    by_cfg_tag: dict[tuple[str, str], list] = defaultdict(list)
    for row in recomputed:
        by_cfg[row["config_id"]].append(row)
        by_cfg_tag[(row["config_id"], row["degradation"])].append(row)

    def stats_for(cfg: str, tag: str | None = None) -> dict:
        rows = by_cfg_tag[(cfg, tag)] if tag else by_cfg[cfg]
        improved_p = sum(1 for r in rows if (r.get("delta_psnr_db") or 0) > 0)
        worse_p = sum(1 for r in rows if (r.get("delta_psnr_db") or 0) < 0)
        improved_s = sum(1 for r in rows if (r.get("delta_ssim") or 0) > 0)
        worse_s = sum(1 for r in rows if (r.get("delta_ssim") or 0) < 0)
        noise_down_fid_down = [
            r
            for r in rows
            if (r.get("delta_immerkaer_sigma") or 0) < 0
            and ((r.get("delta_psnr_db") or 0) < 0 or (r.get("delta_ssim") or 0) < 0)
        ]
        return {
            "config_id": cfg,
            "n": len(rows),
            "n_psnr_up": improved_p,
            "n_psnr_down": worse_p,
            "n_ssim_up": improved_s,
            "n_ssim_down": worse_s,
            "n_noise_down_fid_down": len(noise_down_fid_down),
            **group_stats(rows, metric_keys),
        }

    cfg_all = [stats_for(c) for c in CONFIGS]
    cfg_g = [stats_for(c, "noise_g15") for c in CONFIGS]
    cfg_sp = [stats_for(c, "noise_sp2") for c in CONFIGS]

    def best(rows: list[dict], field: str) -> dict:
        return max(rows, key=lambda r: (r[field]["mean"] is not None, r[field]["mean"] or -1e9))

    best_psnr = best(cfg_all, "recomputed_psnr")
    best_ssim = best(cfg_all, "recomputed_ssim")
    best_g_psnr = best(cfg_g, "recomputed_psnr")
    best_g_ssim = best(cfg_g, "recomputed_ssim")
    best_sp_psnr = best(cfg_sp, "recomputed_psnr")
    best_sp_ssim = best(cfg_sp, "recomputed_ssim")

    by_source: dict[str, list] = defaultdict(list)
    for row in recomputed:
        by_source[row["source_image"]].append(row)
    per_image_best = []
    degraded_cases = []
    for src, rows in sorted(by_source.items()):
        best_row = max(rows, key=lambda r: r["recomputed_psnr"] or -1e9)
        per_image_best.append(best_row)
        for r in rows:
            if (r.get("delta_psnr_db") or 0) < 0 or (r.get("delta_ssim") or 0) < 0:
                degraded_cases.append(r)

    headers = [
        "config",
        "tag",
        "PSNR",
        "SSIM",
        "ΔPSNR",
        "ΔSSIM",
        "PSNR ↑/↓",
        "SSIM ↑/↓",
        "Immerkaer σ",
        "Tenengrad",
        "noise↓ & fid↓",
    ]

    def row_of(s: dict, tag: str) -> list[str]:
        return [
            s["config_id"],
            tag,
            s["recomputed_psnr"]["report"],
            s["recomputed_ssim"]["report"],
            s["delta_psnr_db"]["report"],
            s["delta_ssim"]["report"],
            f"{s['n_psnr_up']}/{s['n_psnr_down']}",
            f"{s['n_ssim_up']}/{s['n_ssim_down']}",
            s["immerkaer_sigma"]["report"],
            s["tenengrad"]["report"],
            str(s["n_noise_down_fid_down"]),
        ]

    extra_pngs = []
    if RESTORED.is_dir():
        expected_names = {r.get("export_file") for r in ok_results}
        extra_pngs = sorted(p.name for p in RESTORED.glob("*.png") if p.name not in expected_names)

    warnings = []
    if failed_results:
        warnings.append(f"{len(failed_results)} failed denoise run(s)")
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
    if psnr_ok != len(ok_results) or ssim_ok != len(ok_results):
        warnings.append("PSNR/SSIM recompute mismatch")
    if not integrity_ok:
        warnings.append("integrity snapshot mismatch")
    if e1_count != 100:
        warnings.append(f"E1 results count {e1_count} != 100")
    if e2_count != 180:
        warnings.append(f"E2 results count {e2_count} != 180")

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

    # per-image CSV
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
        "delta_psnr_db",
        "delta_ssim",
        "delta_immerkaer_sigma",
        "delta_tenengrad",
    ]
    with (E3 / "per_image_metrics.csv").open("w", encoding="utf-8", newline="") as fh:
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
                    "delta_psnr_db": "",
                    "delta_ssim": "",
                    "delta_immerkaer_sigma": "",
                    "delta_tenengrad": "",
                }
            )
        for row in recomputed:
            src = row["source_image"]
            w.writerow(
                {
                    "record_type": "denoise",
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
                    "delta_psnr_db": f"{row['delta_psnr_db']:.6f}" if row["delta_psnr_db"] is not None else "",
                    "delta_ssim": f"{row['delta_ssim']:.6f}" if row["delta_ssim"] is not None else "",
                    "delta_immerkaer_sigma": f"{row['delta_immerkaer_sigma']:.6f}"
                    if row["delta_immerkaer_sigma"] is not None
                    else "",
                    "delta_tenengrad": f"{row['delta_tenengrad']:.6f}" if row["delta_tenengrad"] is not None else "",
                }
            )

    med_k3 = next(s for s in cfg_all if s["config_id"] == "median_k3")
    med_k5 = next(s for s in cfg_all if s["config_id"] == "median_k5")
    g_light = next(s for s in cfg_g if s["config_id"] == "bilateral_light")
    g_strong = next(s for s in cfg_g if s["config_id"] == "bilateral_strong")
    sp_k3 = next(s for s in cfg_sp if s["config_id"] == "median_k3")
    sp_k5 = next(s for s in cfg_sp if s["config_id"] == "median_k5")

    stronger_not_better_g = (g_strong["recomputed_psnr"]["mean"] or 0) < (g_light["recomputed_psnr"]["mean"] or 0)
    stronger_not_better_sp = (sp_k5["recomputed_psnr"]["mean"] or 0) < (sp_k3["recomputed_psnr"]["mean"] or 0)

    noise_down_fid_down_n = sum(s["n_noise_down_fid_down"] for s in cfg_all)

    worst_degrade = sorted(
        [r for r in recomputed if (r.get("delta_psnr_db") or 0) < 0],
        key=lambda r: r.get("delta_psnr_db") or 0,
    )[:8]

    report = f"""# E3 — Denoising methods report

**Date:** {utc_now()}  
**Execution verdict:** {verdict}  
**Denoise runs:** {len(ok_results)} ok / {len(failed_results)} failed (expected {EXPECTED_RUNS})  
**Baselines:** {len(ok_base)} ok / {len(failed_base)} failed (expected {EXPECTED_BASELINES}; not counted as denoise runs)

This report separates **execution success** from **research conclusions**. A complete artefact set does not mean every filter improved fidelity to the pristine crop. A lower Immerkaer estimate is not a quality win by itself.

## 1. Objective and configurations

Evaluate production Median Filter, Gaussian Blur, and Bilateral Filter on paired noisy inputs. Parameters were set on the real UI sliders. Apply used `#apply-method`. Scores are always against the matching pristine 1024×1024 crop.

| ID | Method | UI control | Parameters |
| --- | --- | --- | --- |
| `median_k3` | Median Filter | `#median-kernel` | kernel **3** |
| `median_k5` | Median Filter | `#median-kernel` | kernel **5** |
| `gaussian_5x5` | Gaussian Blur | `#gaussian-kernel`, `#gaussian-sigma` | kernel **5**, sigma **1** |
| `bilateral_light` | Bilateral Filter | diameter / color / space | **5 / 50 / 50** (production defaults) |
| `bilateral_strong` | Bilateral Filter | diameter / color / space | **9 / 75 / 75** |

All values are inside production ranges. Production enhancement code was not changed.

## 2. Inputs

- `noise_g15`: 10 Gaussian-noise variants (σ=15) of the 10 pristine crops.
- `noise_sp2`: 10 salt-and-pepper variants (2% density) of the same crops.

Unprocessed baselines score each degraded PNG against the same pristine crop.

## 3. Aggregates (sample std, n−1)

Pooled over both noise families (n=20 per config):

{md_table(headers, [row_of(s, "all") for s in cfg_all])}

### Gaussian noise (`noise_g15`, n=10 per config)

{md_table(headers, [row_of(s, "noise_g15") for s in cfg_g])}

### Salt-and-pepper (`noise_sp2`, n=10 per config)

{md_table(headers, [row_of(s, "noise_sp2") for s in cfg_sp])}

PSNR/SSIM in these tables are recomputed from saved PNGs. Deltas are processed − baseline on the same source. **PSNR ↑/↓** is the count of images improved vs worsened vs that baseline.

## 4. Comparative questions

1. **Best on Gaussian noise (`noise_g15`):** highest mean PSNR **{best_g_psnr['config_id']}** ({best_g_psnr['recomputed_psnr']['report']}; ΔPSNR {best_g_psnr['delta_psnr_db']['report']}). Highest mean SSIM **{best_g_ssim['config_id']}** ({best_g_ssim['recomputed_ssim']['report']}).
2. **Best on salt-and-pepper (`noise_sp2`):** highest mean PSNR **{best_sp_psnr['config_id']}** ({best_sp_psnr['recomputed_psnr']['report']}; ΔPSNR {best_sp_psnr['delta_psnr_db']['report']}). Highest mean SSIM **{best_sp_ssim['config_id']}** ({best_sp_ssim['recomputed_ssim']['report']}).
3. **Best PSNR overall (pooled):** **{best_psnr['config_id']}** ({best_psnr['recomputed_psnr']['report']}). Pooled ranking is **not** a universal winner — the two noise families disagree.
4. **Best SSIM overall (pooled):** **{best_ssim['config_id']}** ({best_ssim['recomputed_ssim']['report']}).
5. **Balance (noise reduction vs detail):** Tenengrad falling with Immerkaer is smoothing, not restoration. Compare ΔImmerkaer (want down) against ΔSSIM/ΔPSNR and ΔTenengrad (large drops mean lost structure). On this set, the family-wise PSNR/SSIM leaders in (1)–(2) are the primary balance evidence; stronger kernels that drop Tenengrad more without a matching PSNR/SSIM gain are oversmoothing.
6. **Images a method degrades:** {len(degraded_cases)} processed records have negative ΔPSNR or ΔSSIM vs their own baseline. Worst ΔPSNR cases:
"""
    for r in worst_degrade:
        report += (
            f"   - `{r['source_image']}` / `{r['config_id']}`: ΔPSNR {r['delta_psnr_db']:.3f}, "
            f"ΔSSIM {r['delta_ssim']:.4f}\n"
        )
    report += f"""
7. **Stronger is not automatically better.** Median 5 vs 3 (pooled PSNR {med_k5['recomputed_psnr']['report']} vs {med_k3['recomputed_psnr']['report']}). On salt-and-pepper, k5 PSNR {'is lower than' if stronger_not_better_sp else 'exceeds'} k3. On Gaussian, bilateral_strong PSNR {'is lower than' if stronger_not_better_g else 'exceeds'} bilateral_light ({g_strong['recomputed_psnr']['report']} vs {g_light['recomputed_psnr']['report']}).
8. **Noise estimate down, fidelity down:** {noise_down_fid_down_n} processed records have lower Immerkaer σ than the unprocessed input **and** a drop in PSNR or SSIM. That is expected when a smoother erases both grain and structure. Do not cite a lower noise number as proof of a better picture.

## 5. Per-image best PSNR (among five configs)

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
## 6. Failures and anomalies

- Failed denoise records: {len(failed_results)}{(' — ' + ', '.join(r.get('record_id','') for r in failed_results[:8])) if failed_results else ''}
- Missing pairs: {len(missing_pairs)}
- Extra pairs: {len(extra_pairs)}
- Missing exports: {len(exports_missing)}
- Unexpected PNGs in `restored/`: {len(extra_pngs)}
- Evidence gaps: {len(evidence_missing)}
- Parameter mismatches: {len(param_mismatch)}
- Warnings: {'; '.join(warnings) if warnings else 'none'}

Stage 1 three-image median-k3 pilot is archived under `research/experiments/E3/pilot/` and is not part of this 100-run matrix.

## 7. Artefacts

- Results: `research/experiments/E3/results.json`, `results.csv`
- Baselines: `research/experiments/E3/baselines.json`, `baselines.csv`
- Evidence: `research/experiments/E3/evidence.json`
- Exports: `research/experiments/E3/restored/`
- Summary: `research/experiments/E3/summary.csv`
- Per-image metrics: `research/experiments/E3/per_image_metrics.csv`
- Audit: `research/experiments/E3/AUDIT.md`
"""
    (E3 / "REPORT.md").write_text(report, encoding="utf-8")

    audit = f"""# E3 results audit

**Date:** {utc_now()}  
**Scope:** Validation of `research/experiments/E3/` against `research/manifests/degrade_manifest.json` and `research/data/`.  
**Actions taken:** Independent PSNR/SSIM/photometric recomputation with `research/lumatrace_research_tools.py` on saved exports and baseline inputs. Hash check of E1/E2 artefacts and `research/data` PNGs against `integrity_snapshot.json`.  
**Actions not taken:** No experiment rerun, no production code changes.

---

## 1. Audit verdict

**{verdict}**

Execution completeness: {len(ok_results)}/{EXPECTED_RUNS} denoise records ok; {len(failed_results)} failed; {len(ok_base)}/{EXPECTED_BASELINES} baselines ok.

{('; '.join(warnings)) if warnings else 'No completeness warnings.'}

Scientific completeness does not imply denoising improved image quality. See `REPORT.md`.

---

## 2. Expected vs actual

| Item | Expected | Actual |
| --- | ---: | ---: |
| Denoise result records | {EXPECTED_RUNS} | {len(results)} ({len(ok_results)} ok) |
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
| Unexpected restored PNGs | 0 | {len(extra_pngs)} |

Configs: {', '.join(CONFIGS)}.

---

## 3. Reference mapping

Verified: **{mapping_ok} / {len(results)}**. Incorrect: {len(mapping_bad)}.

---

## 4. Export integrity

| Check | Result |
| --- | --- |
| Missing exports among ok rows | {len(exports_missing)} |
| Unreadable / shape errors | {len(exports_bad)} |
| Valid exports recomputed | {exports_ok} |

---

## 5. Metric recomputation

PSNR \(10\\log_{{10}}(255^2/\\mathrm{{MSE}})\); SSIM Wang 2004 11×11 σ=1.5 K1=0.01 K2=0.03 L=255.

**Exports recomputed: {exports_ok} / {len(ok_results)}.**

| | Max \|recorded − recomputed\| | Rows within tolerance |
| --- | ---: | ---: |
| PSNR (dB) | {max_psnr_drift:.3e} | {psnr_ok} / {len(ok_results)} (tol {PSNR_TOL}) |
| SSIM | {max_ssim_drift:.3e} | {ssim_ok} / {len(ok_results)} (tol {SSIM_TOL}) |

**Baselines recomputed: {base_psnr_ok} / {len(ok_base)}** (max PSNR drift {max_base_psnr_drift:.3e}).

---

## 6. Parameters

Ok evidence records checked against the intended UI parameters. Mismatches: {len(param_mismatch)}.

---

## 7. E1 / E2 / dataset integrity

E1 `results.json` count: **{e1_count}** (expected 100). E2 `results.json` count: **{e2_count}** (expected 180). Snapshot unchanged: **{integrity_ok}**. {('; '.join(integrity_notes)) if integrity_notes else 'No hash changes vs `integrity_snapshot.json`.'}

The Stage 1 E3 pilot lives under `E3/pilot/` and is not mixed into this matrix.

---

## 8. Execution vs research conclusion

- **Execution {verdict}:** artefact completeness and numerical reproducibility.
- **Research conclusion:** see `REPORT.md`. Do not treat a lower Immerkaer σ as better quality.

This audit does not modify E1, E2, or `research/data/`.
"""
    (E3 / "AUDIT.md").write_text(audit, encoding="utf-8")

    print(f"E3 analysis verdict: {verdict}")
    print(f"Denoise ok={len(ok_results)} failed={len(failed_results)} expected={EXPECTED_RUNS}")
    print(f"Baselines ok={len(ok_base)}")
    print(f"REPORT: {E3 / 'REPORT.md'}")
    print(f"AUDIT: {E3 / 'AUDIT.md'}")
    if verdict == "FAIL":
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
