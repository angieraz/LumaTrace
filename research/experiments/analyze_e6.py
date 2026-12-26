#!/usr/bin/env python3
"""Independent E6 analysis. Read-only outside research/experiments/E6/."""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import statistics
import sys
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "research"))

import lumatrace_research_tools as lrt  # noqa: E402

E6 = ROOT / "research" / "experiments" / "E6"
DATA = ROOT / "research" / "data"
MANIFEST = ROOT / "research" / "manifests" / "degrade_manifest.json"
TAGS = ("motion15", "motion25", "defocus3")
PILOT_STEM = "Aerial_view_of_a_forest_road_(Unsplash)"
PSNR_TOL = 5e-6
SSIM_TOL = 5e-7
CROP = 256
ORIGIN = (384, 384)
METHOD = "ai-deblur-nafnet-gopro-w32"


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
    if isinstance(value, str) and value.strip().lower() == "inf":
        return math.inf
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) or math.isinf(n) else None


def finite(value):
    n = num(value)
    if n is None or not math.isfinite(n):
        return None
    return n


def mean_std(values: list[float]) -> tuple[int, float | None, float | None, str]:
    finite_vals = [v for v in values if v is not None and math.isfinite(v)]
    n = len(finite_vals)
    if n == 0:
        return 0, None, None, "n/a (n=0)"
    mean = statistics.fmean(finite_vals)
    if n == 1:
        return n, mean, None, f"{mean:.4f} (n=1; sample std undefined)"
    std = statistics.stdev(finite_vals)
    return n, mean, std, f"{mean:.4f} ± {std:.4f} (n={n})"


def fmt(value, digits=4) -> str:
    n = num(value)
    if n is None:
        return "—"
    if math.isinf(n):
        return "inf"
    return f"{n:.{digits}f}"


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
        "psnr_inf": math.isinf(psnr),
        "ssim": float(ssim),
        "width": int(t_rgb.shape[1]),
        "height": int(t_rgb.shape[0]),
        "rms_contrast": photo["rms_contrast"],
        "immerkaer_sigma": photo["immerkaer_sigma"],
        "tenengrad": photo["tenengrad"],
        "p5_p95_span": photo["p5_p95_span"],
        "near_black_pct": photo["near_black_pct"],
        "near_white_pct": photo["near_white_pct"],
    }


def expected_sources(pilot: bool) -> list[dict]:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    rows = [d for d in manifest["degradations"] if d["tag"] in TAGS]
    rows.sort(key=lambda d: (TAGS.index(d["tag"]), d["output_filename"]))
    sources = [
        {
            "source": d["output_filename"],
            "reference": d["reference_filename"],
            "degradation": d["tag"],
        }
        for d in rows
    ]
    if not pilot:
        return sources
    wanted = [
        f"{PILOT_STEM}__motion15.png",
        f"{PILOT_STEM}__motion25.png",
        f"{PILOT_STEM}__defocus3.png",
    ]
    selected = [s for name in wanted for s in sources if s["source"] == name]
    selected.append(
        {
            "source": f"{PILOT_STEM}.png",
            "reference": f"{PILOT_STEM}.png",
            "degradation": "pristine",
        }
    )
    return selected


def write_csv(path: Path, fields: list[str], rows: list[dict]) -> None:
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            writer.writerow({k: "" if row.get(k) is None else row.get(k) for k in fields})


def crop_box(im: Image.Image) -> Image.Image:
    x, y = ORIGIN
    return im.crop((x, y, x + CROP, y + CROP)).convert("RGB")


def make_montage(paths: list[tuple[str, Path]], dest: Path) -> None:
    tiles = []
    for label, path in paths:
        with Image.open(path) as im:
            tile = crop_box(im)
        canvas = Image.new("RGB", (CROP, CROP + 22), (18, 18, 18))
        canvas.paste(tile, (0, 22))
        draw = ImageDraw.Draw(canvas)
        draw.text((6, 4), label, fill=(235, 235, 235))
        tiles.append(canvas)
    gap = 8
    width = len(tiles) * CROP + (len(tiles) - 1) * gap
    sheet = Image.new("RGB", (width, CROP + 22), (8, 8, 8))
    x = 0
    for tile in tiles:
        sheet.paste(tile, (x, 0))
        x += CROP + gap
    dest.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(dest, format="PNG")


def integrity_ok(snapshot: dict) -> tuple[bool, list[str]]:
    problems = []
    files = snapshot.get("files") or {}
    for rel, meta in files.items():
        path = ROOT / rel
        current = sha256_file(path)
        if current != meta.get("sha256"):
            problems.append(f"hash changed: {rel}")
    data_hashes = snapshot.get("data_png_sha256") or {}
    for name, digest in data_hashes.items():
        current = sha256_file(DATA / name)
        if current != digest:
            problems.append(f"dataset hash changed: {name}")
    if snapshot.get("data_png_count") not in (None, len(list(DATA.glob("*.png")))):
        problems.append("dataset PNG count changed")
    return (len(problems) == 0, problems)


def select_visual_cases(rows: list[dict]) -> list[dict]:
    accepted = [r for r in rows if r["status"] == "ok" and r.get("delta_psnr_recomputed") is not None]
    rejected = [r for r in rows if r["status"] == "rejected"]
    cases = []

    def add(kind: str, row: dict | None, note: str) -> None:
        if row is None:
            cases.append({"kind": kind, "present": False, "note": note})
            return
        cases.append(
            {
                "kind": kind,
                "present": True,
                "source_image": row["source_image"],
                "reference_image": row["reference_image"],
                "degradation": row["degradation"],
                "status": row["status"],
                "delta_psnr_db": row.get("delta_psnr_recomputed"),
                "delta_ssim": row.get("delta_ssim_recomputed"),
                "psnr_db": row.get("psnr_recomputed"),
                "ssim": row.get("ssim_recomputed"),
                "export_file": row.get("export_file") or "",
                "note": note,
            }
        )

    motion_ok = [r for r in accepted if r["degradation"] in ("motion15", "motion25")]
    improved = [r for r in motion_ok if r["delta_psnr_recomputed"] > 0]
    if improved:
        best_imp = max(improved, key=lambda r: r["delta_psnr_recomputed"])
        add("successful_restoration", best_imp, "Largest positive PSNR change among accepted motion inputs.")
    else:
        add("successful_restoration", None, "No accepted motion input improved PSNR versus its degraded baseline.")

    if rejected:
        add("rejected_output", rejected[0], "Quality gate rejected this input. The UI exported no PNG.")
    else:
        add("rejected_output", None, "No quality-gate rejection in this set.")

    worse = [r for r in accepted if r["delta_psnr_recomputed"] < 0]
    if worse:
        worst_acc = min(worse, key=lambda r: r["delta_psnr_recomputed"])
        add(
            "accepted_but_worse",
            worst_acc,
            "Accepted output with the most negative PSNR change versus the degraded baseline.",
        )
    else:
        add("accepted_but_worse", None, "No accepted output had a lower PSNR than its degraded baseline.")

    if accepted:
        strongest = max(accepted, key=lambda r: r["delta_psnr_recomputed"])
        weakest = min(accepted, key=lambda r: r["delta_psnr_recomputed"])
        add("strongest_quantitative", strongest, "Largest PSNR change among accepted outputs.")
        add("weakest_quantitative", weakest, "Smallest PSNR change among accepted outputs.")
    else:
        add("strongest_quantitative", None, "No accepted output to rank.")
        add("weakest_quantitative", None, "No accepted output to rank.")
    return cases


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pilot", action="store_true")
    args = parser.parse_args()
    out = E6 / "pilot" if args.pilot else E6
    label = "pilot" if args.pilot else "full"
    sources = expected_sources(args.pilot)
    expected = len(sources)
    ref_by = {s["source"]: s["reference"] for s in sources}
    tag_by = {s["source"]: s["degradation"] for s in sources}

    results = load_json(out / "results.json", [])
    evidence = load_json(out / "evidence.json", [])
    snapshot = load_json(out / "integrity_snapshot.json", {})
    problems: list[str] = []

    if not isinstance(results, list):
        problems.append("results.json is not a list")
        results = []
    ids = [r.get("record_id") for r in results]
    dup = sorted({i for i in ids if i and ids.count(i) > 1})
    if dup:
        problems.append(f"duplicate ids: {dup}")

    by_source = {}
    for rec in results:
        src = rec.get("source_image")
        if src in by_source:
            problems.append(f"duplicate source record: {src}")
        by_source[src] = rec

    rows = []
    psnr_ok = 0
    ssim_ok = 0
    max_psnr = 0.0
    max_ssim = 0.0
    recomputed_n = 0

    for src in sources:
        rec = by_source.get(src["source"])
        if rec is None:
            problems.append(f"missing record for {src['source']}")
            continue
        if rec.get("reference_image") != src["reference"]:
            problems.append(f"reference mismatch for {src['source']}")
        if rec.get("degradation") != src["degradation"]:
            problems.append(f"degradation mismatch for {src['source']}")
        if rec.get("method") != METHOD:
            problems.append(f"method mismatch for {src['source']}")

        base = score_pair(DATA / src["reference"], DATA / src["source"])
        base_psnr = None if base["psnr_inf"] else base["psnr_db"]
        recorded_base = finite(rec.get("baseline_psnr_db"))
        if rec.get("baseline_psnr_db") == "inf":
            if not base["psnr_inf"]:
                problems.append(f"baseline PSNR not inf for {src['source']}")
        elif recorded_base is None or base_psnr is None or abs(recorded_base - base_psnr) > PSNR_TOL:
            problems.append(f"baseline PSNR drift for {src['source']}")
        recorded_base_ssim = finite(rec.get("baseline_ssim"))
        if recorded_base_ssim is None or abs(recorded_base_ssim - base["ssim"]) > SSIM_TOL:
            problems.append(f"baseline SSIM drift for {src['source']}")

        row = {
            "source_image": src["source"],
            "reference_image": src["reference"],
            "degradation": src["degradation"],
            "status": rec.get("status"),
            "quality_gate": rec.get("quality_gate") or "",
            "error_code": rec.get("error_code") or "",
            "baseline_psnr_db": "inf" if base["psnr_inf"] else f"{base['psnr_db']:.6f}",
            "baseline_ssim": f"{base['ssim']:.6f}",
            "baseline_rms_contrast": base["rms_contrast"],
            "baseline_immerkaer_sigma": base["immerkaer_sigma"],
            "baseline_tenengrad": base["tenengrad"],
            "baseline_p5_p95_span": base["p5_p95_span"],
            "wall_ms": rec.get("wall_ms"),
            "engine_duration_ms": rec.get("engine_duration_ms"),
            "init_stage_ms": rec.get("init_stage_ms"),
            "inference_stage_ms": rec.get("inference_stage_ms"),
            "cold_start": rec.get("cold_start"),
            "export_file": rec.get("export_file") or "",
            "output_width": rec.get("output_width"),
            "output_height": rec.get("output_height"),
            "output_format": rec.get("output_format") or "",
            "error": rec.get("error") or "",
        }

        status = rec.get("status")
        if status == "ok":
            export_rel = rec.get("export_file") or ""
            export_path = out / export_rel
            if not export_rel or not export_path.is_file():
                problems.append(f"missing PNG for {src['source']}")
            else:
                scored = score_pair(DATA / src["reference"], export_path)
                recomputed_n += 1
                if scored["width"] != 1024 or scored["height"] != 1024:
                    problems.append(f"output size {scored['width']}x{scored['height']} for {src['source']}")
                rec_psnr = None if scored["psnr_inf"] else scored["psnr_db"]
                recorded = rec.get("psnr_db")
                if recorded == "inf":
                    if not scored["psnr_inf"]:
                        problems.append(f"PSNR not inf for {src['source']}")
                    else:
                        psnr_ok += 1
                else:
                    recorded_psnr = finite(recorded)
                    if recorded_psnr is None or rec_psnr is None:
                        problems.append(f"PSNR missing for {src['source']}")
                    else:
                        drift = abs(recorded_psnr - rec_psnr)
                        max_psnr = max(max_psnr, drift)
                        if drift <= PSNR_TOL:
                            psnr_ok += 1
                        else:
                            problems.append(f"PSNR drift {drift} for {src['source']}")
                recorded_ssim = finite(rec.get("ssim"))
                if recorded_ssim is None:
                    problems.append(f"SSIM missing for {src['source']}")
                else:
                    drift_s = abs(recorded_ssim - scored["ssim"])
                    max_ssim = max(max_ssim, drift_s)
                    if drift_s <= SSIM_TOL:
                        ssim_ok += 1
                    else:
                        problems.append(f"SSIM drift {drift_s} for {src['source']}")
                delta_psnr = None if base_psnr is None or rec_psnr is None else rec_psnr - base_psnr
                delta_ssim = scored["ssim"] - base["ssim"]
                row.update(
                    {
                        "psnr_recomputed": "inf" if scored["psnr_inf"] else rec_psnr,
                        "ssim_recomputed": scored["ssim"],
                        "delta_psnr_recomputed": delta_psnr,
                        "delta_ssim_recomputed": delta_ssim,
                        "rms_contrast": scored["rms_contrast"],
                        "immerkaer_sigma": scored["immerkaer_sigma"],
                        "tenengrad": scored["tenengrad"],
                        "p5_p95_span": scored["p5_p95_span"],
                        "delta_rms_contrast": scored["rms_contrast"] - base["rms_contrast"],
                        "delta_immerkaer_sigma": scored["immerkaer_sigma"] - base["immerkaer_sigma"],
                        "delta_tenengrad": scored["tenengrad"] - base["tenengrad"],
                        "delta_p5_p95_span": scored["p5_p95_span"] - base["p5_p95_span"],
                        "near_black_pct": scored["near_black_pct"],
                        "near_white_pct": scored["near_white_pct"],
                    }
                )
        elif status == "rejected":
            if rec.get("error_code") != "NAFNET_QUALITY_REJECTED":
                problems.append(f"rejected record missing NAFNET_QUALITY_REJECTED: {src['source']}")
            if rec.get("export_file"):
                problems.append(f"rejected record has an export path: {src['source']}")
            if rec.get("psnr_db") not in (None, ""):
                problems.append(f"rejected record has restoration PSNR: {src['source']}")
            row.update(
                {
                    "psnr_recomputed": None,
                    "ssim_recomputed": None,
                    "delta_psnr_recomputed": None,
                    "delta_ssim_recomputed": None,
                }
            )
        elif status == "failed":
            problems.append(f"failed record: {src['source']}: {rec.get('error')}")
        else:
            problems.append(f"unexpected status {status} for {src['source']}")
        rows.append(row)

    extra = [r.get("source_image") for r in results if r.get("source_image") not in ref_by]
    if extra:
        problems.append(f"unexpected sources: {extra}")

    ev_ids = {e.get("record_id") for e in evidence if isinstance(e, dict)}
    for src in sources:
        key = f"{Path(src['source']).stem}::{METHOD}"
        if key not in ev_ids:
            problems.append(f"missing evidence for {src['source']}")
        else:
            ev = next(e for e in evidence if e.get("record_id") == key)
            before = ev.get("beforeApply") or {}
            if before.get("selectedMethod") != METHOD:
                problems.append(f"evidence selectedMethod mismatch for {src['source']}")

    hashes_ok, hash_problems = integrity_ok(snapshot) if snapshot else (False, ["integrity snapshot missing"])
    problems.extend(hash_problems)

    accepted = [r for r in rows if r["status"] == "ok"]
    rejected = [r for r in rows if r["status"] == "rejected"]
    failed = [r for r in rows if r["status"] == "failed"]
    groups = (["motion15", "motion25", "defocus3", "pristine"] if args.pilot else list(TAGS)) + ["all"]

    summary_rows = []
    for group in groups:
        chunk = rows if group == "all" else [r for r in rows if r["degradation"] == group]
        scored = [r for r in chunk if r["status"] == "ok" and finite(r.get("psnr_recomputed")) is not None]
        # pristine identical scores are inf and excluded from finite means
        psnr_n, psnr_mean, psnr_std, psnr_report = mean_std([finite(r.get("psnr_recomputed")) for r in scored])
        ssim_n, ssim_mean, ssim_std, ssim_report = mean_std([finite(r.get("ssim_recomputed")) for r in scored])
        d_n, d_mean, d_std, d_report = mean_std([r.get("delta_psnr_recomputed") for r in scored])
        ds_n, ds_mean, ds_std, ds_report = mean_std([r.get("delta_ssim_recomputed") for r in scored])
        base_n, base_mean, base_std, base_report = mean_std(
            [finite(r.get("baseline_psnr_db")) for r in chunk if r["degradation"] != "pristine"]
        )
        improved = sum(1 for r in scored if (r.get("delta_psnr_recomputed") or 0) > 0)
        degraded = sum(1 for r in scored if (r.get("delta_psnr_recomputed") or 0) < 0)
        unchanged = sum(1 for r in scored if r.get("delta_psnr_recomputed") == 0)
        timed = [r for r in chunk if r["status"] in ("ok", "rejected")]
        w_n, w_mean, w_std, w_report = mean_std([finite(r.get("wall_ms")) for r in timed])
        e_n, e_mean, e_std, e_report = mean_std([finite(r.get("engine_duration_ms")) for r in timed])
        summary_rows.append(
            {
                "group": group,
                "n": len(chunk),
                "n_accepted": sum(1 for r in chunk if r["status"] == "ok"),
                "n_rejected": sum(1 for r in chunk if r["status"] == "rejected"),
                "n_failed": sum(1 for r in chunk if r["status"] == "failed"),
                "baseline_psnr_mean": base_mean,
                "baseline_psnr_std": base_std,
                "psnr_mean": psnr_mean,
                "psnr_std": psnr_std,
                "psnr_n": psnr_n,
                "ssim_mean": ssim_mean,
                "ssim_std": ssim_std,
                "ssim_n": ssim_n,
                "delta_psnr_mean": d_mean,
                "delta_psnr_std": d_std,
                "delta_ssim_mean": ds_mean,
                "delta_ssim_std": ds_std,
                "n_psnr_improved": improved,
                "n_psnr_degraded": degraded,
                "n_psnr_unchanged": unchanged,
                "wall_ms_mean": w_mean,
                "wall_ms_std": w_std,
                "wall_ms_n": w_n,
                "engine_ms_mean": e_mean,
                "engine_ms_std": e_std,
                "psnr_report": psnr_report,
                "ssim_report": ssim_report,
                "delta_psnr_report": d_report,
                "delta_ssim_report": ds_report,
                "baseline_psnr_report": base_report,
                "wall_report": w_report,
                "engine_report": e_report,
            }
        )

    per_fields = [
        "source_image",
        "reference_image",
        "degradation",
        "status",
        "quality_gate",
        "error_code",
        "baseline_psnr_db",
        "baseline_ssim",
        "psnr_recomputed",
        "ssim_recomputed",
        "delta_psnr_recomputed",
        "delta_ssim_recomputed",
        "baseline_tenengrad",
        "tenengrad",
        "delta_tenengrad",
        "baseline_immerkaer_sigma",
        "immerkaer_sigma",
        "delta_immerkaer_sigma",
        "baseline_rms_contrast",
        "rms_contrast",
        "delta_rms_contrast",
        "baseline_p5_p95_span",
        "p5_p95_span",
        "delta_p5_p95_span",
        "wall_ms",
        "engine_duration_ms",
        "init_stage_ms",
        "inference_stage_ms",
        "cold_start",
        "output_width",
        "output_height",
        "output_format",
        "export_file",
        "error",
    ]
    write_csv(out / "per_image_metrics.csv", per_fields, rows)
    summary_fields = [
        "group",
        "n",
        "n_accepted",
        "n_rejected",
        "n_failed",
        "baseline_psnr_mean",
        "baseline_psnr_std",
        "psnr_mean",
        "psnr_std",
        "psnr_n",
        "ssim_mean",
        "ssim_std",
        "ssim_n",
        "delta_psnr_mean",
        "delta_psnr_std",
        "delta_ssim_mean",
        "delta_ssim_std",
        "n_psnr_improved",
        "n_psnr_degraded",
        "n_psnr_unchanged",
        "wall_ms_mean",
        "wall_ms_std",
        "wall_ms_n",
        "engine_ms_mean",
        "engine_ms_std",
    ]
    write_csv(out / "summary.csv", summary_fields, summary_rows)

    crops_dir = out / "crops"
    visual_cases = select_visual_cases(rows)
    crop_files = []
    for case in visual_cases:
        if not case.get("present"):
            continue
        stem = Path(case["source_image"]).stem
        ref_path = DATA / case["reference_image"]
        src_path = DATA / case["source_image"]
        panels = [("reference", ref_path), ("input", src_path)]
        if case["status"] == "ok" and case.get("export_file"):
            panels.append(("nafnet", out / case["export_file"]))
        dest = crops_dir / f"{case['kind']}__{stem}.png"
        try:
            make_montage(panels, dest)
            case["crop"] = str(dest.relative_to(out)).replace("\\", "/")
            crop_files.append(case["crop"])
        except Exception as exc:  # noqa: BLE001
            problems.append(f"crop failed for {case['kind']}: {exc}")

    visual = {
        "generated_at": utc_now(),
        "scope": label,
        "crop_size": CROP,
        "crop_origin": list(ORIGIN),
        "inspection_status": "pending",
        "cases": visual_cases,
        "findings": [],
        "note": "Visual findings are filled only after the crop PNGs are inspected. No finding is inferred from PSNR alone.",
    }
    existing_visual = load_json(out / "visual_assessment.json", None)
    if isinstance(existing_visual, dict) and existing_visual.get("inspection_status") == "complete":
        visual["inspection_status"] = "complete"
        visual["findings"] = existing_visual.get("findings") or []
        visual["inspected_at"] = existing_visual.get("inspected_at")
    (out / "visual_assessment.json").write_text(json.dumps(visual, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    verdict = "PASS" if not problems and len(rows) == expected and len(accepted) + len(rejected) == expected else "FAIL"
    if len(accepted) + len(rejected) != expected:
        problems.append(f"completed {len(accepted) + len(rejected)} != {expected}")
        verdict = "FAIL"

    def group_line(group: str) -> str:
        row = next(r for r in summary_rows if r["group"] == group)
        return (
            f"| {group} | {row['n']} | {row['n_accepted']} | {row['n_rejected']} | {row['n_failed']} | "
            f"{row['baseline_psnr_report']} | {row['psnr_report']} | {row['ssim_report']} | "
            f"{row['delta_psnr_report']} | {row['n_psnr_improved']} | {row['n_psnr_degraded']} | {row['wall_report']} |"
        )

    table = "\n".join(group_line(g) for g in groups)
    per_lines = []
    for r in rows:
        per_lines.append(
            "| {src} | {tag} | {status} | {base} | {psnr} | {dpsnr} | {ssim} | {wall} |".format(
                src=r["source_image"],
                tag=r["degradation"],
                status=r["status"],
                base=r["baseline_psnr_db"],
                psnr="—" if r.get("psnr_recomputed") is None else fmt(r.get("psnr_recomputed"), 4),
                dpsnr="—" if r.get("delta_psnr_recomputed") is None else fmt(r.get("delta_psnr_recomputed"), 4),
                ssim="—" if r.get("ssim_recomputed") is None else fmt(r.get("ssim_recomputed"), 4),
                wall="—" if r.get("wall_ms") in (None, "") else str(r.get("wall_ms")),
            )
        )

    visual_status = visual.get("inspection_status")
    report = f"""# E6 — AI Deblurring (NAFNet) {label} report

**Date:** {utc_now()}  
**Technical audit:** {verdict}  
**Visual inspection:** {visual_status}

## Method

Each input was uploaded in the production UI, processed with **AI Deblurring** (`ai-deblur-nafnet-gopro-w32`), and exported as PNG only when the UI published a result. PSNR and SSIM are versus the matching pristine 1024×1024 crop. The degraded file is the baseline input, not the reference.

NAFNet-GoPro-width32 is a motion-blur model. `__defocus3` is an out-of-domain test. A successful UI run is not successful restoration. A quality-gate rejection (`NAFNET_QUALITY_REJECTED`) produces no output image, so restoration metrics are omitted for those records.

Sample standard deviation uses n−1. Means of restoration scores use accepted outputs only.

## Counts

| Item | Value |
| --- | ---: |
| Expected records | {expected} |
| Accepted | {len(accepted)} |
| Rejected | {len(rejected)} |
| Failed | {len(failed)} |

## Results by group

| Group | n | accepted | rejected | failed | baseline PSNR | restored PSNR | restored SSIM | ΔPSNR | PSNR up | PSNR down | wall ms |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- | --- | ---: | ---: | --- |
{table}

Defocus rows are reported as measured. They are not a claim that NAFNet restores defocus.

## Per image

| Source | Tag | Status | Baseline PSNR | Restored PSNR | ΔPSNR | Restored SSIM | Wall ms |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
{chr(10).join(per_lines)}

## Timing

Wall time is the browser interval from Apply to completion. Engine duration is `getState().lastDurationMs` when the UI exposed it. `inferenceMs` is not exposed by `getState()`. Progress-derived init and inference intervals are stored when the progress log contained the corresponding labels.

## Visual assessment

Crop origin (384, 384), size 256×256. Files: {", ".join(f"`{c}`" for c in crop_files) if crop_files else "none"}.

Inspection status: **{visual_status}**. Findings are recorded in `visual_assessment.json` only after the crops are inspected.

## Limitations

- The model is intended for motion blur. Defocus results do not establish defocus restoration.
- Quality-gate acceptance is numerical safety, not visual quality.
- The UI does not distinguish gate `warning` from gate `accepted`.
- Rejected pixels are not exported, so rejected cases have no restoration crop.
- PSNR and SSIM measure pixel agreement with the pristine crop. They are not a perceptual ranking.
- Higher Tenengrad is not restored detail.
- Reference-free metrics are comparable here because accepted output size equals input size.

## Problems

{chr(10).join("- " + p for p in problems) if problems else "None."}
"""
    (out / "REPORT.md").write_text(report, encoding="utf-8")

    audit = f"""# E6 results audit ({label})

**Date:** {utc_now()}  
**Verdict:** {verdict}

| Check | Result |
| --- | --- |
| Expected records | {expected} |
| Accepted | {len(accepted)} |
| Rejected | {len(rejected)} |
| Failed | {len(failed)} |
| Duplicate ids | {len(dup)} |
| Restoration PSNR recomputed within {PSNR_TOL} | {psnr_ok} / {len(accepted)} (max drift {max_psnr:.3e}) |
| Restoration SSIM recomputed within {SSIM_TOL} | {ssim_ok} / {len(accepted)} (max drift {max_ssim:.3e}) |
| Integrity hashes unchanged | {hashes_ok} |
| Output size | 1024×1024 required for accepted PNGs |

Problems: {"; ".join(problems) if problems else "none"}

Scoring used `lumatrace_research_tools.py` against the matching pristine reference. Rejected records were kept without fabricated PNGs. This audit does not rank perceptual quality.
"""
    (out / "AUDIT.md").write_text(audit, encoding="utf-8")

    print(f"E6 {label} analysis {verdict}")
    print(f"accepted {len(accepted)} rejected {len(rejected)} failed {len(failed)} expected {expected}")
    print(f"PSNR recomputed {psnr_ok}/{len(accepted)} max drift {max_psnr:.3e}")
    print(f"SSIM recomputed {ssim_ok}/{len(accepted)} max drift {max_ssim:.3e}")
    if problems:
        for p in problems:
            print("PROBLEM", p)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
