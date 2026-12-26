#!/usr/bin/env python3
"""Independent E5 analysis. Read-only outside research/experiments/E5/."""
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

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "research"))

import lumatrace_research_tools as lrt  # noqa: E402

E5 = ROOT / "research" / "experiments" / "E5"
DATA = ROOT / "research" / "data"
MANIFEST = ROOT / "research" / "manifests" / "degrade_manifest.json"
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
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def mean_std(values: list[float]) -> tuple[int, float | None, float | None, str]:
    finite = [v for v in values if v is not None and math.isfinite(v)]
    n = len(finite)
    if n == 0:
        return 0, None, None, "n/a (n=0)"
    mean = statistics.fmean(finite)
    if n == 1:
        return n, mean, None, f"{mean:.4f} (n=1; sample std undefined)"
    std = statistics.stdev(finite)
    return n, mean, std, f"{mean:.4f} ± {std:.4f} (n={n})"


def score_pair(ref_path: Path, test_path: Path) -> dict:
    r_arr, _, _ = lrt.load_image(ref_path)
    t_arr, _, _ = lrt.load_image(test_path)
    r_rgb = lrt.rgb_view(r_arr)
    t_rgb = lrt.rgb_view(t_arr)
    if r_rgb.shape != t_rgb.shape:
        raise ValueError(f"shape {r_rgb.shape} vs {t_rgb.shape}")
    psnr = lrt.psnr_db(r_rgb, t_rgb)
    ssim = lrt.ssim_index(r_rgb, t_rgb)
    return {
        "psnr_db": None if math.isinf(psnr) else float(psnr),
        "ssim": float(ssim),
        "width": int(t_rgb.shape[1]),
        "height": int(t_rgb.shape[0]),
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pilot", action="store_true")
    args = parser.parse_args()
    out = E5 / "pilot" if args.pilot else E5
    expected = 1 if args.pilot else 10
    label = "pilot" if args.pilot else "full"

    results = load_json(out / "results.json", [])
    evidence = load_json(out / "evidence.json", [])
    snapshot = load_json(out / "integrity_snapshot.json", {})
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    sources = [d for d in manifest["degradations"] if d["tag"] == "lr4"]
    sources.sort(key=lambda d: d["output_filename"])
    if args.pilot:
        sources = [d for d in sources if d["output_filename"] == "Aerial_view_of_a_forest_road_(Unsplash)__lr4.png"]
    ref_by = {d["output_filename"]: d["reference_filename"] for d in sources}

    methods = ("ai-upscale-x4", "bicubic-x4")
    problems = []
    recomputed = []
    max_psnr = 0.0
    max_ssim = 0.0
    psnr_ok = 0
    ssim_ok = 0

    ids = [r.get("record_id") for r in results]
    dup = sorted({i for i in ids if i and ids.count(i) > 1})
    if dup:
        problems.append(f"duplicate ids: {dup}")

    for method in methods:
        rows = [r for r in results if r.get("method") == method]
        ok = [r for r in rows if r.get("status") == "ok"]
        failed = [r for r in rows if r.get("status") != "ok"]
        if len(ok) != expected:
            problems.append(f"{method} ok {len(ok)} != {expected}")
        if failed:
            problems.append(f"{method} failed {len(failed)}")
        seen = {r.get("source_image") for r in rows}
        for src in sources:
            if src["output_filename"] not in seen:
                problems.append(f"missing {method} for {src['output_filename']}")
        for r in ok:
            src = r.get("source_image")
            if ref_by.get(src) != r.get("reference_image"):
                problems.append(f"reference mismatch {r.get('record_id')}")
                continue
            rel = r.get("export_file") or ""
            path = out / rel
            if not path.is_file():
                problems.append(f"missing file {rel}")
                continue
            try:
                scored = score_pair(DATA / r["reference_image"], path)
            except Exception as exc:  # noqa: BLE001
                problems.append(f"score {rel}: {exc}")
                continue
            if scored["width"] != 1024 or scored["height"] != 1024:
                problems.append(f"size {rel} {scored['width']}x{scored['height']}")
            rec_p = num(r.get("psnr_db"))
            rec_s = num(r.get("ssim"))
            dp = abs((rec_p or 0) - (scored["psnr_db"] or 0))
            ds = abs((rec_s or 0) - scored["ssim"])
            max_psnr = max(max_psnr, dp)
            max_ssim = max(max_ssim, ds)
            if rec_p is not None and dp <= PSNR_TOL:
                psnr_ok += 1
            else:
                problems.append(f"psnr drift {r.get('record_id')}")
            if rec_s is not None and ds <= SSIM_TOL:
                ssim_ok += 1
            else:
                problems.append(f"ssim drift {r.get('record_id')}")
            recomputed.append({**r, "recomputed_psnr": scored["psnr_db"], "recomputed_ssim": scored["ssim"]})

    ai_evidence = [e for e in evidence if e.get("method") == "ai-upscale-x4" and not e.get("error")]
    for e in ai_evidence:
        before = e.get("beforeApply") or {}
        if before.get("selectedMethod") != "ai-upscale-x4":
            problems.append(f"UI method not confirmed for {e.get('source_image')}")
        planned = (before.get("planned") or [{}])[0]
        if planned.get("methodId") != "ai-upscale-x4":
            problems.append(f"planner mismatch for {e.get('source_image')}")

    integrity_ok = True
    integrity_notes = []
    for rel, meta in (snapshot.get("files") or {}).items():
        now_hash = sha256_file(ROOT / rel)
        if meta.get("sha256") and now_hash != meta.get("sha256"):
            integrity_ok = False
            integrity_notes.append(rel)
    for name, prev in (snapshot.get("data_png_sha256") or {}).items():
        if sha256_file(DATA / name) != prev:
            integrity_ok = False
            integrity_notes.append(name)
    if not integrity_ok:
        problems.append("integrity hash changed: " + ", ".join(integrity_notes[:8]))

    expected_scores = expected * 2
    verdict = "PASS" if not problems and psnr_ok == expected_scores and ssim_ok == expected_scores else "FAIL"

    pairs = []
    for src in sources:
        name = src["output_filename"]
        ai = next((r for r in recomputed if r.get("source_image") == name and r.get("method") == "ai-upscale-x4"), None)
        bi = next((r for r in recomputed if r.get("source_image") == name and r.get("method") == "bicubic-x4"), None)
        if not ai or not bi:
            continue
        d_psnr = ai["recomputed_psnr"] - bi["recomputed_psnr"]
        d_ssim = ai["recomputed_ssim"] - bi["recomputed_ssim"]
        pairs.append(
            {
                "source": name,
                "reference": src["reference_filename"],
                "ai": ai,
                "bi": bi,
                "d_psnr": d_psnr,
                "d_ssim": d_ssim,
            }
        )
    if not args.pilot and len({p["source"] for p in pairs}) != expected:
        problems.append(f"unique paired images {len(pairs)} != {expected}")
        verdict = "FAIL"

    fields = [
        "source_image",
        "reference_image",
        "ai_psnr_db",
        "ai_ssim",
        "bicubic_psnr_db",
        "bicubic_ssim",
        "delta_psnr_ai_minus_bicubic",
        "delta_ssim_ai_minus_bicubic",
        "higher_psnr",
        "higher_ssim",
        "ai_wall_ms",
        "ai_engine_duration_ms",
        "ai_init_stage_ms",
        "ai_inference_stage_ms",
        "ai_cold_start",
    ]
    with (out / "per_image_metrics.csv").open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fields)
        writer.writeheader()
        for p in pairs:
            writer.writerow(
                {
                    "source_image": p["source"],
                    "reference_image": p["reference"],
                    "ai_psnr_db": f"{p['ai']['recomputed_psnr']:.6f}",
                    "ai_ssim": f"{p['ai']['recomputed_ssim']:.6f}",
                    "bicubic_psnr_db": f"{p['bi']['recomputed_psnr']:.6f}",
                    "bicubic_ssim": f"{p['bi']['recomputed_ssim']:.6f}",
                    "delta_psnr_ai_minus_bicubic": f"{p['d_psnr']:.6f}",
                    "delta_ssim_ai_minus_bicubic": f"{p['d_ssim']:.6f}",
                    "higher_psnr": "ai" if p["d_psnr"] > 0 else "bicubic" if p["d_psnr"] < 0 else "tie",
                    "higher_ssim": "ai" if p["d_ssim"] > 0 else "bicubic" if p["d_ssim"] < 0 else "tie",
                    "ai_wall_ms": "" if p["ai"].get("wall_ms") is None else p["ai"].get("wall_ms"),
                    "ai_engine_duration_ms": ""
                    if p["ai"].get("engine_duration_ms") is None
                    else p["ai"].get("engine_duration_ms"),
                    "ai_init_stage_ms": "" if p["ai"].get("init_stage_ms") is None else p["ai"].get("init_stage_ms"),
                    "ai_inference_stage_ms": ""
                    if p["ai"].get("inference_stage_ms") is None
                    else p["ai"].get("inference_stage_ms"),
                    "ai_cold_start": "" if p["ai"].get("cold_start") is None else p["ai"].get("cold_start"),
                }
            )

    def block(method: str, key: str) -> str:
        rows = [r for r in recomputed if r.get("method") == method]
        _n, _m, _s, report = mean_std([num(r.get(key)) for r in rows])
        return report

    n_dpsnr, mean_dpsnr, std_dpsnr, dpsnr_report = mean_std([p["d_psnr"] for p in pairs])
    n_dssim, mean_dssim, std_dssim, dssim_report = mean_std([p["d_ssim"] for p in pairs])
    ai_psnr_wins = sum(1 for p in pairs if p["d_psnr"] > 0)
    bi_psnr_wins = sum(1 for p in pairs if p["d_psnr"] < 0)
    ai_ssim_wins = sum(1 for p in pairs if p["d_ssim"] > 0)
    bi_ssim_wins = sum(1 for p in pairs if p["d_ssim"] < 0)
    psnr_ties = sum(1 for p in pairs if p["d_psnr"] == 0)
    ssim_ties = sum(1 for p in pairs if p["d_ssim"] == 0)

    per_rows = []
    for p in pairs:
        per_rows.append(
            f"| `{p['source']}` | {p['ai']['recomputed_psnr']:.4f} | {p['ai']['recomputed_ssim']:.4f} | "
            f"{p['bi']['recomputed_psnr']:.4f} | {p['bi']['recomputed_ssim']:.4f} | "
            f"{p['d_psnr']:+.4f} | {p['d_ssim']:+.4f} | "
            f"{'AI' if p['d_psnr'] > 0 else 'Bicubic' if p['d_psnr'] < 0 else 'tie'} | "
            f"{'AI' if p['d_ssim'] > 0 else 'Bicubic' if p['d_ssim'] < 0 else 'tie'} |"
        )

    summary_rows = []
    for method, psnr_key, ssim_key in (
        ("ai-upscale-x4", "recomputed_psnr", "recomputed_ssim"),
        ("bicubic-x4", "recomputed_psnr", "recomputed_ssim"),
    ):
        rows = [r for r in recomputed if r.get("method") == method]
        pn, pm, ps, _ = mean_std([r.get(psnr_key) for r in rows])
        sn, sm, ss, _ = mean_std([r.get(ssim_key) for r in rows])
        summary_rows.append(
            {
                "method": method,
                "psnr_mean": "" if pm is None else f"{pm:.6f}",
                "psnr_std": "" if ps is None else f"{ps:.6f}",
                "psnr_n": pn,
                "ssim_mean": "" if sm is None else f"{sm:.6f}",
                "ssim_std": "" if ss is None else f"{ss:.6f}",
                "ssim_n": sn,
                "delta_psnr_mean": "",
                "delta_psnr_std": "",
                "delta_psnr_n": "",
                "delta_ssim_mean": "",
                "delta_ssim_std": "",
                "delta_ssim_n": "",
            }
        )
    summary_rows.append(
        {
            "method": "ai_minus_bicubic",
            "psnr_mean": "",
            "psnr_std": "",
            "psnr_n": "",
            "ssim_mean": "",
            "ssim_std": "",
            "ssim_n": "",
            "delta_psnr_mean": "" if mean_dpsnr is None else f"{mean_dpsnr:.6f}",
            "delta_psnr_std": "" if std_dpsnr is None else f"{std_dpsnr:.6f}",
            "delta_psnr_n": n_dpsnr,
            "delta_ssim_mean": "" if mean_dssim is None else f"{mean_dssim:.6f}",
            "delta_ssim_std": "" if std_dssim is None else f"{std_dssim:.6f}",
            "delta_ssim_n": n_dssim,
        }
    )
    with (out / "summary.csv").open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(summary_rows[0].keys()))
        writer.writeheader()
        writer.writerows(summary_rows)

    scope = (
        "Pilot (1 image). The other nine `lr4` inputs were not run."
        if args.pilot
        else "All 10 `lr4` inputs. The forest-road pilot was copied in and was not rerun."
    )
    ai_better_psnr = [p["source"] for p in pairs if p["d_psnr"] > 0]
    bi_better_psnr = [p["source"] for p in pairs if p["d_psnr"] < 0]
    ai_better_ssim = [p["source"] for p in pairs if p["d_ssim"] > 0]
    bi_better_ssim = [p["source"] for p in pairs if p["d_ssim"] < 0]
    mean_winner_psnr = "neither (no pairs)" if mean_dpsnr is None else ("AI Upscale" if mean_dpsnr > 0 else "Bicubic" if mean_dpsnr < 0 else "tie")
    mean_winner_ssim = "neither (no pairs)" if mean_dssim is None else ("AI Upscale" if mean_dssim > 0 else "Bicubic" if mean_dssim < 0 else "tie")

    def name_list(items: list[str]) -> str:
        if not items:
            return "none"
        return "\n".join(f"- `{name}`" for name in items)

    report = f"""# E5 — AI Upscale ×4 vs Bicubic ({label})

**Date:** {utc_now()}  
**Execution verdict:** {verdict}  
**Scope:** {scope}

## Methodology

Each `lr4` input is a 256×256 Pillow-BICUBIC downsample of a pristine 1024×1024 crop. AI Upscale ×4 was run through the production UI (`data-method="ai-upscale-x4"`, `#apply-method`, PNG export). Bicubic ×4 used the research toolkit's Pillow BICUBIC kernel. Both outputs were scored with `score_pair.py` against the matching pristine crop. The degraded file was never the reference.

Sample standard deviation uses n−1. It is undefined for n=1.

Higher PSNR or SSIM means closer agreement with the pristine pixels. It does not by itself mean the reconstruction looks more natural or restores detail that was lost in the downsample. A method can add plausible texture and still lose on PSNR when those pixels differ from the original.

## Aggregates

| Method | PSNR | SSIM | Wall time (ms) |
| --- | --- | --- | --- |
| AI Upscale ×4 | {block('ai-upscale-x4', 'recomputed_psnr')} | {block('ai-upscale-x4', 'recomputed_ssim')} | {block('ai-upscale-x4', 'wall_ms')} |
| Bicubic ×4 | {block('bicubic-x4', 'recomputed_psnr')} | {block('bicubic-x4', 'recomputed_ssim')} | n/a (research CLI, not timed as UI inference) |

Mean difference (AI − Bicubic): PSNR {dpsnr_report}; SSIM {dssim_report}.

On the mean, **{mean_winner_psnr}** is higher in PSNR and **{mean_winner_ssim}** is higher in SSIM. That is a result on these 10 crops, not a claim that AI Upscale is universally better or worse.

Per-image wins (strictly greater): PSNR AI {ai_psnr_wins} / Bicubic {bi_psnr_wins} / tie {psnr_ties}. SSIM AI {ai_ssim_wins} / Bicubic {bi_ssim_wins} / tie {ssim_ties}.

### AI higher PSNR

{name_list(ai_better_psnr)}

### Bicubic higher PSNR

{name_list(bi_better_psnr)}

### AI higher SSIM

{name_list(ai_better_ssim)}

### Bicubic higher SSIM

{name_list(bi_better_ssim)}

## Per image

| Input | AI PSNR | AI SSIM | Bicubic PSNR | Bicubic SSIM | ΔPSNR | ΔSSIM | Higher PSNR | Higher SSIM |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
{chr(10).join(per_rows)}

Δ is AI minus Bicubic.

## Timing

AI wall time is the UI interval from clicking Apply until processing finishes. `init_stage_ms` is the observed progress interval from the model-initialization label to the first tile message. `inference_stage_ms` is from that tile message to processing-done when that timestamp was captured. Missing inference times are left blank. They are not filled in after the fact. The forest-road pilot stored initialization only; its completion label was cleared before the poll, so its `inference_stage_ms` stays empty. A cold start is the first AI run on a fresh page. Skipping the already finished pilot does not count as a warm start.

Sharpness and noise were not compared. The UI marks them not comparable when the output grid changes.

## Limitations

- Ten aerial crops and one degradation (bicubic ×4 downscale). This does not cover other blur, noise, or scale factors.
- PSNR and SSIM score pixel agreement with the pristine crop. They can penalize texture that looks plausible but does not match the original pixels.
- The production model is Real-ESRGAN general-x4v3 in the browser worker, one 256 px tile per input. Timings are for that path, not a GPU server.
- Bicubic time was not measured. Only AI wall time, and the observed init/inference split when the progress log provided it.
- No viewer study was run, so the report does not rank realism.

## Problems

{('none' if not problems else chr(10).join('- ' + p for p in problems))}

## Artefacts

- `{out.relative_to(ROOT).as_posix()}/results.json`
- `{out.relative_to(ROOT).as_posix()}/results.csv`
- `{out.relative_to(ROOT).as_posix()}/evidence.json`
- `{out.relative_to(ROOT).as_posix()}/summary.csv`
- `{out.relative_to(ROOT).as_posix()}/per_image_metrics.csv`
- `{out.relative_to(ROOT).as_posix()}/restored/`
- `{out.relative_to(ROOT).as_posix()}/bicubic/`
- `{out.relative_to(ROOT).as_posix()}/AUDIT.md`
- Pilot originals remain in `{ (E5 / 'pilot').relative_to(ROOT).as_posix() }/`
"""
    (out / "REPORT.md").write_text(report, encoding="utf-8")

    audit = f"""# E5 results audit ({label})

**Date:** {utc_now()}  
**Verdict:** {verdict}

| Check | Result |
| --- | --- |
| Expected images | {expected} |
| AI records ok | {sum(1 for r in results if r.get('method')=='ai-upscale-x4' and r.get('status')=='ok')} |
| Bicubic records ok | {sum(1 for r in results if r.get('method')=='bicubic-x4' and r.get('status')=='ok')} |
| Duplicate ids | {len(dup)} |
| PSNR recomputed within {PSNR_TOL} | {psnr_ok} / {expected_scores} (max drift {max_psnr:.3e}) |
| SSIM recomputed within {SSIM_TOL} | {ssim_ok} / {expected_scores} (max drift {max_ssim:.3e}) |
| Output size | 1024×1024 required |
| E1–E4 and research/data hashes | {integrity_ok} |

Problems: {('none' if not problems else '; '.join(problems))}

Scoring used `lumatrace_research_tools.py` against the pristine reference. No production file was modified. This audit does not rank perceptual quality.
"""
    (out / "AUDIT.md").write_text(audit, encoding="utf-8")
    print(f"E5 {label} analysis verdict: {verdict}")
    if problems:
        for p in problems:
            print(" -", p)
    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
