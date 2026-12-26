#!/usr/bin/env python3
"""Independent E7 analysis. Writes summary, chart, report, and audit under E7/."""
from __future__ import annotations

import csv
import hashlib
import json
import math
import statistics
from datetime import datetime, timezone
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[2]
E7 = ROOT / "research" / "experiments" / "E7"
DATA = ROOT / "research" / "data"
WARM_RUNS = 3

POINTS = [
    ("clahe_1024", "clahe", 1024, 1024),
    ("clahe_2048", "clahe", 2048, 2048),
    ("bilateral_1024", "bilateral-filter", 1024, 1024),
    ("bilateral_2048", "bilateral-filter", 2048, 2048),
    ("upscale_256", "ai-upscale-x4", 256, 1024),
    ("upscale_512", "ai-upscale-x4", 512, 2048),
    ("upscale_1024", "ai-upscale-x4", 1024, 4096),
    ("nafnet_512", "ai-deblur-nafnet-gopro-w32", 512, 512),
    ("nafnet_748", "ai-deblur-nafnet-gopro-w32", 748, 748),
    ("nafnet_1024", "ai-deblur-nafnet-gopro-w32", 1024, 1024),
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


def median(values: list[float]) -> float | None:
    if not values:
        return None
    return float(statistics.median(values))


def sample_std(values: list[float]) -> float | None:
    if len(values) < 2:
        return None
    return float(statistics.stdev(values))


def fmt(value, digits=1) -> str:
    if value is None:
        return "—"
    return f"{value:.{digits}f}"


def successful_slot(results: list[dict], point_id: str, run_type: str, run_number: int) -> dict | None:
    prefix = f"{point_id}::{run_type}::{run_number}::"
    hits = [
        r
        for r in results
        if str(r.get("record_id", "")).startswith(prefix)
        and r.get("status") in ("ok", "rejected")
        and r.get("protocol_valid") is not False
    ]
    return hits[-1] if hits else None


def main() -> int:
    results = load_json(E7 / "results.json", [])
    evidence = load_json(E7 / "evidence.json", [])
    snapshot = load_json(E7 / "integrity_snapshot.json", {})
    session = load_json(E7 / "session.json", {})
    problems: list[str] = []
    warnings: list[str] = []

    if not isinstance(results, list):
        problems.append("results.json is not a list")
        results = []

    ids = [r.get("record_id") for r in results]
    dup = sorted({i for i in ids if i and ids.count(i) > 1})
    if dup:
        problems.append(f"duplicate record ids: {dup}")

    evidence_ids = {e.get("record_id") for e in evidence if isinstance(e, dict)}
    for rec in results:
        rid = rec.get("record_id")
        if rid not in evidence_ids:
            problems.append(f"missing evidence for {rid}")
        else:
            ev = next(e for e in evidence if e.get("record_id") == rid)
            if not ev.get("ui"):
                problems.append(f"evidence is not marked as UI for {rid}")
            shot = ev.get("ui_screenshot")
            if rec.get("status") in ("ok", "rejected", "timeout") and shot:
                if not (E7 / shot).is_file():
                    problems.append(f"missing screenshot for {rid}")
            before = ev.get("beforeApply") or {}
            if rec.get("status") in ("ok", "rejected") and before.get("selectedMethod") != rec.get("method"):
                problems.append(f"UI method mismatch for {rid}")
        if rec.get("peak_memory_bytes") not in (None, ""):
            problems.append(f"peak memory was filled for {rid}; readiness required it to stay empty")
        if rec.get("input_width") is None or rec.get("wall_ms") is None and rec.get("status") in ("ok", "rejected"):
            problems.append(f"completed run missing timing or dimensions: {rid}")

    summary_rows = []
    for point_id, method, in_side, out_side in POINTS:
        cold = successful_slot(results, point_id, "cold", 1)
        warm_ok = []
        warm_rejected = []
        for n in range(1, WARM_RUNS + 1):
            slot = successful_slot(results, point_id, "warm", n)
            if slot is None:
                problems.append(f"missing completed warm run {point_id} #{n}")
                continue
            if slot.get("input_width") != in_side or slot.get("input_height") != in_side:
                problems.append(f"input size mismatch {slot.get('record_id')}")
            if slot.get("status") == "ok":
                if slot.get("output_width") != out_side or slot.get("output_height") != out_side:
                    problems.append(f"output size mismatch {slot.get('record_id')}")
                warm_ok.append(slot)
            elif slot.get("status") == "rejected":
                warm_rejected.append(slot)
        rejected_walls = [float(r["wall_ms"]) for r in warm_rejected if r.get("wall_ms") is not None]
        if cold is None:
            problems.append(f"missing completed cold run {point_id}")
        else:
            if cold.get("input_width") != in_side or cold.get("input_height") != in_side:
                problems.append(f"cold input size mismatch {point_id}")
            if cold.get("status") == "ok" and (
                cold.get("output_width") != out_side or cold.get("output_height") != out_side
            ):
                problems.append(f"cold output size mismatch {point_id}")

        walls = [float(r["wall_ms"]) for r in warm_ok if r.get("wall_ms") is not None]
        engines = [float(r["engine_duration_ms"]) for r in warm_ok if isinstance(r.get("engine_duration_ms"), (int, float))]
        if len(walls) < WARM_RUNS:
            warnings.append(f"{point_id}: successful warm runs {len(walls)} < {WARM_RUNS}")
        summary_rows.append(
            {
                "point_id": point_id,
                "method": method,
                "input_width": in_side,
                "input_height": in_side,
                "input_mp": round(in_side * in_side / 1e6, 4),
                "cold_status": None if cold is None else cold.get("status"),
                "cold_wall_ms": None if cold is None else cold.get("wall_ms"),
                "cold_engine_ms": None if cold is None else cold.get("engine_duration_ms"),
                "cold_init_ms": None if cold is None else cold.get("init_ms"),
                "warm_ok_n": len(walls),
                "warm_rejected_n": len(warm_rejected),
                "rejected_warm_median_ms": median(rejected_walls),
                "rejected_warm_min_ms": min(rejected_walls) if rejected_walls else None,
                "rejected_warm_max_ms": max(rejected_walls) if rejected_walls else None,
                "warm_median_ms": median(walls),
                "warm_min_ms": min(walls) if walls else None,
                "warm_max_ms": max(walls) if walls else None,
                "warm_std_ms": sample_std(walls),
                "warm_engine_median_ms": median(engines),
                "peak_memory_bytes": None,
            }
        )

    failed = [r for r in results if r.get("status") in ("failed", "timeout")]
    rejected = [r for r in results if r.get("status") == "rejected"]
    warmups = [r for r in results if r.get("run_type") == "resume_warmup"]
    excluded = [r for r in results if r.get("protocol_valid") is False]
    if excluded:
        warnings.append(
            f"{len(excluded)} successful records are excluded from warm summaries because the page was reloaded before them"
        )

    # Integrity
    for rel, meta in (snapshot.get("files") or {}).items():
        if sha256_file(ROOT / rel) != meta.get("sha256"):
            problems.append(f"hash changed: {rel}")
    for name, digest in (snapshot.get("data_png_sha256") or {}).items():
        if sha256_file(DATA / name) != digest:
            problems.append(f"dataset hash changed: {name}")
    for name, digest in (snapshot.get("e7_inputs") or {}).items():
        if sha256_file(E7 / "inputs" / name) != digest:
            problems.append(f"E7 input hash changed: {name}")

    fields = [
        "point_id",
        "method",
        "input_width",
        "input_height",
        "input_mp",
        "cold_status",
        "cold_wall_ms",
        "cold_engine_ms",
        "cold_init_ms",
        "warm_ok_n",
        "warm_rejected_n",
        "warm_median_ms",
        "warm_min_ms",
        "warm_max_ms",
        "warm_std_ms",
        "warm_engine_median_ms",
        "peak_memory_bytes",
    ]
    with (E7 / "summary.csv").open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fields)
        writer.writeheader()
        for row in summary_rows:
            writer.writerow({k: "" if row.get(k) is None else row.get(k) for k in fields})

    # Chart of warm medians only
    fig, ax = plt.subplots(figsize=(9.5, 5.4))
    methods = []
    for row in summary_rows:
        if row["method"] not in methods:
            methods.append(row["method"])
    for method in methods:
        xs = []
        ys = []
        for row in summary_rows:
            if row["method"] == method and row["warm_median_ms"] is not None:
                xs.append(row["input_mp"])
                ys.append(row["warm_median_ms"] / 1000.0)
        if xs:
            ax.plot(xs, ys, marker="o", label=method)
    ax.set_xlabel("Input megapixels")
    ax.set_ylabel("Warm-run median wall time (s)")
    ax.set_yscale("log")
    ax.set_title("E7 successful warm-run median time by input size")
    ax.grid(True, alpha=0.3)
    ax.legend()
    fig.tight_layout()
    fig.savefig(E7 / "timing_chart.png", dpi=140)
    plt.close(fig)

    # CSV/JSON consistency
    csv_rows = list(csv.DictReader((E7 / "results.csv").open(encoding="utf-8")))
    if len(csv_rows) != len(results):
        problems.append(f"results.csv rows {len(csv_rows)} != results.json {len(results)}")
    csv_ids = [r.get("record_id") for r in csv_rows]
    if csv_ids != ids:
        problems.append("results.csv record order or ids differ from results.json")

    verdict = "FAIL" if problems else ("PASS WITH WARNINGS" if warnings or failed or rejected or warmups else "PASS")
    if not problems and (warnings or failed or rejected):
        verdict = "PASS WITH WARNINGS"

    table = []
    for row in summary_rows:
        table.append(
            "| {point} | {method} | {side}×{side} | {cold} | {n} | {med} | {mn} | {mx} | {std} |".format(
                point=row["point_id"],
                method=row["method"],
                side=row["input_width"],
                cold=fmt(row["cold_wall_ms"], 0) if row["cold_wall_ms"] is not None else "—",
                n=row["warm_ok_n"],
                med=fmt(row["warm_median_ms"], 1),
                mn=fmt(row["warm_min_ms"], 0),
                mx=fmt(row["warm_max_ms"], 0),
                std=fmt(row["warm_std_ms"], 1),
            )
        )

    report = f"""# E7 — Performance benchmark report

**Date:** {utc_now()}  
**Audit:** {verdict}

## Methodology

Each benchmark point was executed through the production LumaTrace UI: upload, method selection, parameter controls, and `#apply-method`. Node did not call the enhancement engine.

For each of the 10 points the runner performed one cold-start run on a fresh page, then {WARM_RUNS} warm runs on the same page. Wall-clock time is the interval from the Apply click until the UI left the processing state. Cold and warm results are not combined.

Warm summaries use successful (`ok`) runs only. A NAFNet quality rejection is stored as `rejected` and is excluded from the warm median. Failed and timed-out attempts are kept in `results.json`.

Engine duration is `getState().lastDurationMs` when the UI returned a number. Otherwise the field is empty. Peak memory is empty because a reliable peak measurement was not available.

CLAHE used clip limit 2 and tile grid 8. Bilateral Filter used diameter 5, sigmaColor 50, and sigmaSpace 50. AI methods have no sliders.

Inputs are the files in `inputs/`, generated from one pristine crop. The 2048×2048 file is a LANCZOS upscale of the 1024 crop.

The first pass failed on warm runs 1 and 3 because re-selecting the same file did not fire the upload change event. Those 16 failed attempts are preserved. The runner then reloaded the page, so the following warm-run-2 successes were not warm measurements. Those 8 records are kept and marked `protocol_valid: false`. After the upload fix, the missing warm slots were measured again. Resume warmups restored a loaded runtime and are excluded from both cold and warm summaries.

`session.json` was rewritten at the start of the resume session. Its free-memory value is the resume session, not the first session.

## Hardware and software

| Item | Value |
| --- | --- |
| CPU | {session.get("cpus", "")} |
| Logical CPUs | {session.get("logical_cpus", "")} |
| RAM bytes | {session.get("total_mem_bytes", "")} |
| Free RAM bytes at session start | {session.get("free_mem_bytes", "")} |
| OS | {session.get("platform", "")} {session.get("release", "")} |
| Node | {session.get("node", "")} |
| Browser | Playwright Chromium, headless |
| Application | LumaTrace production tree, package version 0.2.0 |

## Results

Times are milliseconds.

| Point | Method | Input | Cold wall | Warm n | Warm median | Warm min | Warm max | Warm std |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
{chr(10).join(table)}

![Warm-run median wall time](timing_chart.png)

The chart uses a logarithmic time axis so the sub-second CLAHE and Bilateral medians remain visible beside the AI methods. NAFNet 512 and 748 have no successful warm median and are omitted from the chart.

### Rejected NAFNet runs

The forest-road inputs at 512×512 and 748×748 were rejected by the quality gate on the cold run and on all three warm runs. Those durations are real UI executions. They are not successful restoration timings.

| Point | Cold wall ms | Rejected warm walls ms | Rejected warm median ms |
| --- | ---: | --- | ---: |
{rejected_table(summary_rows, results)}

## Counts

| Item | Value |
| --- | ---: |
| Result records | {len(results)} |
| Successful records | {sum(1 for r in results if r.get("status") == "ok")} |
| Rejected records | {len(rejected)} |
| Failed or timed-out records | {len(failed)} |
| Resume warmup records | {len(warmups)} |

## Limitations

- Peak memory was not measured.
- CLAHE and Bilateral Filter engine duration is reported only when the UI exposed it.
- Initialization splits are reported only when the progress or status log contained the labels.
- Methods do different work. Compare each method with itself across input size.
- The 2048 input is an upscaled 1024 crop.
- NAFNet 748×748 is padded internally to 752×752; the uploaded and published size remains 748×748.
- Three warm runs describe this machine and this session. They are not a general scalability proof.

## Conclusions

{conclusion_text(summary_rows)}

## Problems

{chr(10).join("- " + p for p in problems) if problems else "None."}

## Warnings

{chr(10).join("- " + w for w in warnings) if warnings else "None."}
"""
    (E7 / "REPORT.md").write_text(report, encoding="utf-8")

    audit = f"""# E7 audit

**Date:** {utc_now()}  
**Verdict:** {verdict}

| Check | Result |
| --- | --- |
| Planned points | {len(POINTS)} |
| Result records | {len(results)} |
| Duplicate record ids | {len(dup)} |
| Failed or timed-out records preserved | {len(failed)} |
| Rejected records preserved | {len(rejected)} |
| Peak memory left empty | {all(r.get("peak_memory_bytes") in (None, "") for r in results)} |
| CSV rows match JSON | {len(csv_rows) == len(results)} |

Problems: {"; ".join(problems) if problems else "none"}

Warnings: {"; ".join(warnings) if warnings else "none"}

The audit recomputed warm medians from `results.json`. It does not treat a successful UI run as a quality result.
"""
    (E7 / "AUDIT.md").write_text(audit, encoding="utf-8")

    print(f"E7 analysis {verdict}")
    print(f"records {len(results)} failed {len(failed)} rejected {len(rejected)}")
    if problems:
        for p in problems:
            print("PROBLEM", p)
        return 1
    return 0


def rejected_table(rows: list[dict], results: list[dict]) -> str:
    lines = []
    for row in rows:
        if row["warm_rejected_n"] == 0 and row.get("cold_status") != "rejected":
            continue
        walls = []
        for rec in results:
            if (
                rec.get("point_id") == row["point_id"]
                and rec.get("run_type") == "warm"
                and rec.get("status") == "rejected"
                and rec.get("protocol_valid") is not False
            ):
                walls.append(str(rec.get("wall_ms")))
        lines.append(
            f"| {row['point_id']} | {fmt(row['cold_wall_ms'], 0)} | {', '.join(walls) if walls else '—'} | {fmt(row.get('rejected_warm_median_ms'), 1)} |"
        )
    return "\n".join(lines) if lines else "| — | — | — | — |"


def conclusion_text(rows: list[dict]) -> str:
    lines = []
    by_method: dict[str, list[dict]] = {}
    for row in rows:
        by_method.setdefault(row["method"], []).append(row)
    for method, group in by_method.items():
        usable = [r for r in group if r["warm_median_ms"] is not None]
        if len(usable) < 2:
            lines.append(f"- {method}: fewer than two warm medians are available, so no resolution comparison is made.")
            continue
        usable.sort(key=lambda r: r["input_mp"])
        parts = [f"{r['input_width']}×{r['input_height']} median {r['warm_median_ms']:.1f} ms" for r in usable]
        first = usable[0]["warm_median_ms"]
        last = usable[-1]["warm_median_ms"]
        direction = "increased" if last > first else "decreased" if last < first else "did not change"
        extra = ""
        if method == "ai-upscale-x4":
            extra = " The 512 and 1024 warm runs varied widely, so these medians are not a stable scaling curve."
        lines.append(
            f"- {method}: warm median wall time {direction} from the smallest to the largest measured input ({'; '.join(parts)}).{extra}"
        )
    lines.append(
        "- NAFNet 512×512 and 748×748 were rejected on every run, so a successful three-size NAFNet comparison is not available."
    )
    lines.append("- These statements describe the measured medians only. They are not a scalability model.")
    return "\n".join(lines)


if __name__ == "__main__":
    raise SystemExit(main())
