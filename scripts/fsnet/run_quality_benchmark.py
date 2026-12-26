"""Stage 7.3B — FSNet GoPro vs NAFNet-GoPro-w32 quality benchmark.

Research only. Does not export ONNX, touch production adapters, or change weights.

FSNet: official Motion_deblurring eval.py (reflect-pad ×8, output[2], crop, clamp for metrics).
NAFNet: verified production ONNX via onnxruntime CPU (zero-pad ×16, crop) — same graph as WASM.
"""
from __future__ import annotations

import json
import sys
import time
import traceback
from pathlib import Path

import numpy as np
import onnxruntime as ort
import psutil
import torch
import torch.nn.functional as F
from PIL import Image, ImageDraw, ImageFont
from skimage.metrics import peak_signal_noise_ratio, structural_similarity

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str((ROOT / "scripts").resolve()))
from fsnet.FSNet import build_net  # noqa: E402

QUALITY = ROOT / "docs" / "research" / "nafnet-quality"
OUT = ROOT / "docs" / "research" / "fsnet-quality"
FSNET_PKL = ROOT / "vendor" / "models" / "fsnet" / "gopro.pkl"
NAFNET_ONNX = ROOT / "vendor" / "models" / "nafnet-gopro-w32" / "nafnet-gopro-w32.onnx"
FSNET_SHA = "565efc0c9691efd28ac07a10f6540321e7b1db1301e940ee1306f59c156fa876"
NAFNET_SHA = "4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936"
PROC = psutil.Process()


def sha256_file(path: Path) -> str:
    import hashlib

    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_hwc(rel: str, h: int, w: int) -> np.ndarray:
    raw = np.frombuffer((QUALITY / rel).read_bytes(), dtype=np.float32)
    if raw.size != h * w * 3:
        raise ValueError(f"{rel} size {raw.size} != {h*w*3}")
    return np.ascontiguousarray(raw.reshape(h, w, 3))


def hwc_to_nchw(hwc: np.ndarray) -> np.ndarray:
    return np.transpose(hwc, (2, 0, 1))[None].copy()


def nchw_to_hwc(nchw: np.ndarray) -> np.ndarray:
    return np.transpose(nchw[0], (1, 2, 0)).copy()


def save_png(path: Path, hwc: np.ndarray) -> None:
    u8 = np.clip(np.rint(np.clip(hwc, 0, 1) * 255.0), 0, 255).astype(np.uint8)
    Image.fromarray(u8, "RGB").save(path)


def rss_mb() -> float:
    return PROC.memory_info().rss / (1024 * 1024)


def analyze_raw(nchw: np.ndarray) -> dict:
    x = nchw.astype(np.float64, copy=False)
    finite = np.isfinite(x)
    nan = int(np.isnan(x).sum())
    pos = int(np.isposinf(x).sum())
    neg = int(np.isneginf(x).sum())
    vals = x[finite]
    below = int((x < 0).sum())
    above = int((x > 1).sum())
    total = int(x.size)
    return {
        "nan": nan,
        "posInf": pos,
        "negInf": neg,
        "finite": nan == 0 and pos == 0 and neg == 0,
        "below0": below,
        "above1": above,
        "clipPct": ((below + above) / total) * 100 if total else 0.0,
        "min": float(vals.min()) if vals.size else None,
        "max": float(vals.max()) if vals.size else None,
        "mean": float(vals.mean()) if vals.size else None,
    }


def metrics_vs(pred_hwc: np.ndarray, ref_hwc: np.ndarray) -> dict:
    a = np.clip(pred_hwc, 0, 1)
    b = np.clip(ref_hwc, 0, 1)
    psnr = float(peak_signal_noise_ratio(b, a, data_range=1.0))
    ssim = float(structural_similarity(b, a, channel_axis=2, data_range=1.0))
    return {"psnr": round(psnr, 4), "ssim": round(ssim, 4)}


def color_shift(pred: np.ndarray, src: np.ndarray) -> dict:
    d = pred.reshape(-1, 3).mean(0) - src.reshape(-1, 3).mean(0)
    return {
        "dR": round(float(d[0]), 4),
        "dG": round(float(d[1]), 4),
        "dB": round(float(d[2]), 4),
        "l1": round(float(np.abs(d).sum()), 4),
    }


def reset_avgpool(model: torch.nn.Module) -> None:
    for m in model.modules():
        if m.__class__.__name__ == "AvgPool2d":
            m.kernel_size = None


def fsnet_infer(model, hwc: np.ndarray, which: int = 2):
    x = torch.from_numpy(hwc_to_nchw(hwc))
    h, w = int(x.shape[2]), int(x.shape[3])
    H = ((h + 7) // 8) * 8
    W = ((w + 7) // 8) * 8
    if H != h or W != w:
        x = F.pad(x, (0, W - w, 0, H - h), mode="reflect")
    reset_avgpool(model)
    t0 = time.perf_counter()
    with torch.no_grad():
        outs = model(x)
        pred = outs[which][:, :, :h, :w]
    infer_s = time.perf_counter() - t0
    raw = pred.cpu().numpy()
    return raw, outs, infer_s


def nafnet_infer(session, hwc: np.ndarray):
    x = hwc_to_nchw(hwc)
    n, c, h, w = x.shape
    ph = (16 - h % 16) % 16
    pw = (16 - w % 16) % 16
    if ph or pw:
        x = np.pad(x, ((0, 0), (0, 0), (0, ph), (0, pw)), mode="constant")
    t0 = time.perf_counter()
    out = session.run(None, {session.get_inputs()[0].name: x.astype(np.float32)})[0]
    infer_s = time.perf_counter() - t0
    return out[:, :, :h, :w], infer_s


def select_entries(manifest: dict) -> list[dict]:
    extra = []
    selected = []
    for e in manifest["entries"]:
        eid = e["id"]
        if e.get("kind") == "perf":
            continue
        deg = (e.get("degradation") or {}).get("type")
        if eid.startswith("real_img") and eid.endswith("_as_is"):
            selected.append(e)
        elif eid.startswith("realish_"):
            selected.append(e)
        elif e.get("kind") == "photo_synthetic":
            selected.append(e)
        elif e.get("kind") == "synthetic" and deg == "motion":
            selected.append(e)
        elif eid in (
            "synth_texture_gauss_s2.0",
            "synth_building_gauss_s3.5",
            "synth_landscape_defocus_r5",
        ):
            selected.append(e)
    # Near-sharp: feed clean images
    for src_id, tag in (
        ("synth_landscape_motion_L9_A0", "near_sharp_landscape"),
        ("synth_text_motion_L9_A0", "near_sharp_text"),
        ("synth_texture_motion_L9_A0", "near_sharp_texture"),
    ):
        src = next(x for x in manifest["entries"] if x["id"] == src_id)
        extra.append(
            {
                "id": tag,
                "kind": "near_sharp",
                "category": src["category"],
                "has_reference": True,
                "height": src["height"],
                "width": src["width"],
                "clean_f32": src["clean_f32"],
                "clean_png": src["clean_png"],
                "input_is_clean": True,
                "degradation": {"type": "none"},
            }
        )
    return selected + extra


def sheet(panels: list[tuple[str, np.ndarray]], path: Path) -> None:
    h, w = panels[0][1].shape[:2]
    label_h = 22
    canvas = Image.new("RGB", (w * len(panels), h + label_h), (20, 20, 20))
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.load_default()
    for i, (title, img) in enumerate(panels):
        u8 = np.clip(np.rint(np.clip(img, 0, 1) * 255.0), 0, 255).astype(np.uint8)
        canvas.paste(Image.fromarray(u8, "RGB"), (i * w, label_h))
        draw.text((i * w + 4, 4), title, fill=(240, 240, 240), font=font)
    canvas.save(path)


def load_case(entry: dict) -> tuple[np.ndarray, np.ndarray | None, np.ndarray]:
    h, w = entry["height"], entry["width"]
    if entry.get("input_is_clean"):
        clean = read_hwc(entry["clean_f32"], h, w)
        return clean, clean, clean
    if entry.get("has_reference"):
        blur = read_hwc(entry["blurred_f32"], h, w)
        clean = read_hwc(entry["clean_f32"], h, w)
        return blur, clean, blur
    inp = read_hwc(entry["input_f32"], h, w)
    return inp, None, inp


def run_model_pair(fs_model, naf_sess, blur, which=2):
    rec = {"fsnet": None, "nafnet": None}
    try:
        raw, outs, t = fsnet_infer(fs_model, blur, which=which)
        rec["fsnet"] = {
            "ok": True,
            "infer_s": round(t, 4),
            "n_outputs": len(outs),
            "raw": analyze_raw(raw),
            "hwc": nchw_to_hwc(raw),
            "exception": None,
        }
        rec["_fs_outs"] = outs
    except Exception as exc:  # noqa: BLE001 — record research failures
        rec["fsnet"] = {
            "ok": False,
            "infer_s": None,
            "exception": f"{type(exc).__name__}: {exc}",
            "traceback": traceback.format_exc()[-1500:],
        }
    try:
        raw, t = nafnet_infer(naf_sess, blur)
        rec["nafnet"] = {
            "ok": True,
            "infer_s": round(t, 4),
            "raw": analyze_raw(raw),
            "hwc": nchw_to_hwc(raw),
            "exception": None,
        }
    except Exception as exc:  # noqa: BLE001
        rec["nafnet"] = {
            "ok": False,
            "infer_s": None,
            "exception": f"{type(exc).__name__}: {exc}",
            "traceback": traceback.format_exc()[-1500:],
        }
    return rec


def main() -> int:
    for sub in ("input", "fsnet", "nafnet", "compare"):
        (OUT / sub).mkdir(parents=True, exist_ok=True)

    f_sha = sha256_file(FSNET_PKL)
    n_sha = sha256_file(NAFNET_ONNX)
    if f_sha != FSNET_SHA:
        raise SystemExit(f"FSNet sha mismatch {f_sha}")
    if n_sha != NAFNET_SHA:
        raise SystemExit(f"NAFNet sha mismatch {n_sha}")

    print("Loading FSNet…")
    fs_state = torch.load(FSNET_PKL, map_location="cpu", weights_only=False)
    fs_model = build_net()
    fs_model.load_state_dict(fs_state["model"], strict=True)
    fs_model.eval()

    print("Loading NAFNet ONNX (ORT CPU)…")
    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    naf_sess = ort.InferenceSession(str(NAFNET_ONNX), so, providers=["CPUExecutionProvider"])

    manifest = json.loads((QUALITY / "manifest.json").read_text(encoding="utf-8"))
    entries = select_entries(manifest)
    print(f"quality cases {len(entries)}")

    # --- which FSNet head is official ---
    probe_e = next(x for x in entries if x["id"] == "synth_landscape_motion_L15_A30")
    blur_p, clean_p, _ = load_case(probe_e)
    raw2, outs, _ = fsnet_infer(fs_model, blur_p, which=2)
    heads = []
    h, w = blur_p.shape[:2]
    for i, o in enumerate(outs):
        y = o[:, :, : o.shape[2], : o.shape[3]]
        y_up = F.interpolate(y, size=(h, w), mode="bilinear", align_corners=False)
        hwc = nchw_to_hwc(y_up.detach().cpu().numpy())
        m = metrics_vs(hwc, clean_p)
        heads.append(
            {
                "index": i,
                "native_hw": [int(o.shape[2]), int(o.shape[3])],
                "psnr_vs_gt_upsampled": m["psnr"],
                "ssim_vs_gt_upsampled": m["ssim"],
                "official_eval_uses": i == 2,
            }
        )
        save_png(OUT / "compare" / f"fsnet_head{i}_landscape_L15.png", hwc)
    print("FSNet heads", json.dumps(heads))

    cases = []
    compare_ids = {
        "synth_landscape_motion_L9_A0",
        "synth_landscape_motion_L21_A90",
        "synth_text_motion_L15_A30",
        "synth_texture_motion_L21_A90",
        "synth_building_motion_L15_A30",
        "photo_img1_motion",
        "photo_img100_motion",
        "realish_img104_shake",
        "realish_img104_moving",
        "real_img0_as_is",
        "real_img13_as_is",
        "real_img101_as_is",
        "near_sharp_landscape",
        "near_sharp_text",
        "synth_texture_gauss_s2.0",
    }

    for i, entry in enumerate(entries, 1):
        eid = entry["id"]
        print(f"[{i}/{len(entries)}] {eid}", flush=True)
        blur, clean, orig = load_case(entry)
        pair = run_model_pair(fs_model, naf_sess, blur)
        row = {
            "id": eid,
            "kind": entry.get("kind"),
            "category": entry.get("category"),
            "degradation": entry.get("degradation"),
            "has_reference": bool(entry.get("has_reference")),
            "size": [entry["height"], entry["width"]],
            "fsnet": None,
            "nafnet": None,
        }
        save_png(OUT / "input" / f"{eid}.png", orig)
        for name in ("fsnet", "nafnet"):
            rec = pair[name]
            slim = {k: v for k, v in rec.items() if k != "hwc"}
            if rec.get("ok"):
                hwc = rec["hwc"]
                save_png(OUT / name / f"{eid}.png", hwc)
                slim["color_shift_vs_input"] = color_shift(np.clip(hwc, 0, 1), orig)
                if clean is not None:
                    slim["vs_gt"] = metrics_vs(hwc, clean)
                    slim["blur_vs_gt"] = metrics_vs(orig, clean)
                    slim["delta_psnr"] = round(slim["vs_gt"]["psnr"] - slim["blur_vs_gt"]["psnr"], 4)
                    slim["delta_ssim"] = round(slim["vs_gt"]["ssim"] - slim["blur_vs_gt"]["ssim"], 4)
                slim["lpips"] = None
            row[name] = slim
        if eid in compare_ids and pair["fsnet"].get("ok") and pair["nafnet"].get("ok"):
            panels = [("input", orig), ("FSNet", pair["fsnet"]["hwc"]), ("NAFNet", pair["nafnet"]["hwc"])]
            if clean is not None:
                panels = [("clean", clean)] + panels
            sheet(panels, OUT / "compare" / f"{eid}.png")
        cases.append(row)

    # --- performance ladder ---
    print("Performance ladder…")
    perf = []
    sizes = [(128, "perf_128"), (256, "perf_256"), (384, None)]
    for size, mid in sizes:
        if mid:
            e = next(x for x in manifest["entries"] if x["id"] == mid)
            img = read_hwc(e["blurred_f32"], size, size)
        else:
            rng = np.random.default_rng(20261208)
            img = rng.random((size, size, 3), dtype=np.float32)
        # warmup
        _ = fsnet_infer(fs_model, img)
        _ = nafnet_infer(naf_sess, img)
        rss0 = rss_mb()
        peak = rss0
        t_fs = []
        t_nf = []
        for _ in range(2):
            _, _, t = fsnet_infer(fs_model, img)
            t_fs.append(t)
            peak = max(peak, rss_mb())
            _, t = nafnet_infer(naf_sess, img)
            t_nf.append(t)
            peak = max(peak, rss_mb())
        perf.append(
            {
                "size": [size, size],
                "fsnet_infer_s": [round(x, 4) for x in t_fs],
                "nafnet_ort_cpu_infer_s": [round(x, 4) for x in t_nf],
                "fsnet_mean_s": round(float(np.mean(t_fs)), 4),
                "nafnet_mean_s": round(float(np.mean(t_nf)), 4),
                "rss_before_mb": round(rss0, 1),
                "rss_peak_mb": round(peak, 1),
                "runtime_note": "FSNet=PyTorch CPU; NAFNet=ONNX Runtime CPU (same ONNX as WASM production)",
            }
        )
        print(f"  {size}: FSNet {perf[-1]['fsnet_mean_s']}s  NAFNet {perf[-1]['nafnet_mean_s']}s  peakRSS {peak:.0f}MB")

    def bucket_stats(pred, kinds=None, deg=None, cats=None):
        rows = []
        for c in cases:
            if not c.get("has_reference"):
                continue
            if kinds and c["kind"] not in kinds:
                continue
            if deg and (c.get("degradation") or {}).get("type") != deg:
                continue
            if cats and c.get("category") not in cats:
                continue
            a = c[pred]
            if a and a.get("ok") and a.get("delta_psnr") is not None:
                rows.append(a)
        if not rows:
            return None
        return {
            "n": len(rows),
            "mean_delta_psnr": round(float(np.mean([r["delta_psnr"] for r in rows])), 4),
            "mean_delta_ssim": round(float(np.mean([r["delta_ssim"] for r in rows])), 4),
            "mean_psnr": round(float(np.mean([r["vs_gt"]["psnr"] for r in rows])), 4),
            "wins_psnr": None,
            "clip_ge_50": int(sum(1 for r in rows if r["raw"]["clipPct"] >= 50)),
            "nonfinite": int(sum(1 for r in rows if not r["raw"]["finite"])),
        }

    motion_fs = bucket_stats("fsnet", deg="motion")
    motion_nf = bucket_stats("nafnet", deg="motion")
    if motion_fs and motion_nf:
        wins_fs = wins_nf = 0
        for c in cases:
            if (c.get("degradation") or {}).get("type") != "motion":
                continue
            if not (c["fsnet"] and c["nafnet"] and c["fsnet"].get("ok") and c["nafnet"].get("ok")):
                continue
            if c["fsnet"].get("delta_psnr") is None:
                continue
            if c["fsnet"]["delta_psnr"] > c["nafnet"]["delta_psnr"]:
                wins_fs += 1
            elif c["nafnet"]["delta_psnr"] > c["fsnet"]["delta_psnr"]:
                wins_nf += 1
        motion_fs["wins_psnr_vs_other"] = wins_fs
        motion_nf["wins_psnr_vs_other"] = wins_nf

    report = {
        "stage": "7.3B",
        "lpips": "not available (package not installed; no new dependency added)",
        "fsnet": {
            "file": "vendor/models/fsnet/gopro.pkl",
            "sha256": f_sha,
            "runtime": "PyTorch 2.9.0+cpu",
            "pad": "reflect ×8",
            "output_index": 2,
            "heads": heads,
        },
        "nafnet": {
            "file": "vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx",
            "sha256": n_sha,
            "runtime": f"onnxruntime {ort.__version__} CPUExecutionProvider",
            "pad": "zero ×16",
            "note": "Same ONNX as production WASM path; CPU ORT used so both models share this host without a WASM FSNet graph.",
        },
        "n_cases": len(cases),
        "summary": {
            "motion_fsnet": motion_fs,
            "motion_nafnet": motion_nf,
            "near_sharp_fsnet": bucket_stats("fsnet", kinds={"near_sharp"}),
            "near_sharp_nafnet": bucket_stats("nafnet", kinds={"near_sharp"}),
        },
        "perf": perf,
        "cases": cases,
    }
    (OUT / "results.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("wrote", OUT / "results.json")
    print("summary", json.dumps(report["summary"], indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
