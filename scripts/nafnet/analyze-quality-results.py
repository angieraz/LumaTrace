import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
r = json.loads((ROOT / "docs/research/nafnet-quality/results.json").read_text(encoding="utf-8"))
rows = [x for x in r["results"] if x.get("metrics")]

print("WORST PSNR delta:")
for x in sorted(rows, key=lambda x: x["metrics"]["psnr_delta"])[:15]:
    print(
        f"  {x['metrics']['psnr_delta']:+7.2f}  {x['id']}  clip={x['clamping']['clipPct']:.2f}%  "
        f"range=[{x['clamping']['min']},{x['clamping']['max']}]"
    )

print("BEST PSNR delta:")
for x in sorted(rows, key=lambda x: -x["metrics"]["psnr_delta"])[:12]:
    print(f"  {x['metrics']['psnr_delta']:+7.2f}  {x['id']}  clip={x['clamping']['clipPct']:.2f}%")

mot = [
    x
    for x in rows
    if x.get("degradation")
    and x["degradation"]["type"] == "motion"
    and x["metrics"]["psnr_restored_vs_clean"] > 10
]
print(
    "motion non-catastrophic n",
    len(mot),
    "mean dPSNR",
    sum(x["metrics"]["psnr_delta"] for x in mot) / len(mot),
    "mean dSSIM",
    sum(x["metrics"]["ssim_delta"] for x in mot) / len(mot),
)

photo_mot = [
    x
    for x in rows
    if x["category"] in ("natural_photograph", "camera_shake_proxy", "moving_object_proxy")
    and x.get("degradation", {}).get("type") == "motion"
    and x["metrics"]["psnr_restored_vs_clean"] > 10
]
print(
    "photo/shake motion non-cat n",
    len(photo_mot),
    "mean dPSNR",
    sum(x["metrics"]["psnr_delta"] for x in photo_mot) / len(photo_mot) if photo_mot else None,
    "mean dSSIM",
    sum(x["metrics"]["ssim_delta"] for x in photo_mot) / len(photo_mot) if photo_mot else None,
)

cat = [x for x in rows if x["metrics"]["psnr_restored_vs_clean"] < 10]
print("catastrophes psnr_out<10:", len(cat))
for x in cat:
    print(" ", x["id"], x["metrics"]["psnr_delta"], x["clamping"])

for x in r["results"]:
    if x["kind"] == "real_noref":
        print("noref", x["id"], "clip", x["clamping"]["clipPct"], "range", x["clamping"]["min"], x["clamping"]["max"])

print("perf", r["performance"])
print("summary.all", r["summary"]["all"])
