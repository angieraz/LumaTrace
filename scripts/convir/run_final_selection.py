"""Stage 7.4 — ConvIR GoPro vs existing LumaTrace motion candidates.

Research only. Does not touch production adapters, Workers, gates, or vendor weights.
"""
from __future__ import annotations

import hashlib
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
from convir.ConvIR import build_net  # noqa: E402

QUALITY = ROOT / "docs" / "research" / "nafnet-quality"
FSNET_JSON = ROOT / "docs" / "research" / "fsnet-quality" / "results.json"
OUT = ROOT / "docs" / "research" / "final-deblur-comparison"
CONVIR_PKL = OUT / "weights" / "convir_gopro.pkl"
NAFNET_ONNX = ROOT / "vendor" / "models" / "nafnet-gopro-w32" / "nafnet-gopro-w32.onnx"
RESTORMER_ONNX = ROOT / "vendor" / "models" / "restormer-dpdd-single" / "restormer-dpdd-single.onnx"
UNIMOTION_ONNX = ROOT / "docs" / "research" / "nafnet64-unimotion" / "nafnet64-unimotion-plain.onnx"
PROC = psutil.Process()

GAP_IDS = {
    "real_img0_as_is",
    "real_img13_as_is",
    "photo_img1_motion",
    "photo_img100_motion",
    "near_sharp_landscape",
    "near_sharp_texture",
    "synth_texture_gauss_s2.0",
    "synth_text_motion_L9_A0",
    "synth_landscape_motion_L21_A90",
}

COMPARE_IDS = {
    "real_img0_as_is",
    "real_img13_as_is",
    "photo_img1_motion",
    "photo_img100_motion",
    "near_sharp_landscape",
    "near_sharp_texture",
    "synth_text_motion_L9_A0",
    "synth_landscape_motion_L21_A90",
    "synth_texture_gauss_s2.0",
    "realish_img104_shake",
}


def sha256_file(path: Path) -> str:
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


def pack_ok(raw_nchw: np.ndarray, infer_s: float, orig: np.ndarray, clean: np.ndarray | None) -> dict:
    hwc = nchw_to_hwc(raw_nchw)
    slim = {
        "ok": True,
        "infer_s": round(infer_s, 4),
        "raw": analyze_raw(raw_nchw),
        "exception": None,
        "color_shift_vs_input": color_shift(np.clip(hwc, 0, 1), orig),
        "lpips": None,
        "hwc": hwc,
    }
    if clean is not None:
        slim["vs_gt"] = metrics_vs(hwc, clean)
        slim["blur_vs_gt"] = metrics_vs(orig, clean)
        slim["delta_psnr"] = round(slim["vs_gt"]["psnr"] - slim["blur_vs_gt"]["psnr"], 4)
        slim["delta_ssim"] = round(slim["vs_gt"]["ssim"] - slim["blur_vs_gt"]["ssim"], 4)
    return slim


def pack_fail(exc: BaseException) -> dict:
    return {
        "ok": False,
        "infer_s": None,
        "exception": f"{type(exc).__name__}: {exc}",
        "traceback": traceback.format_exc()[-1500:],
    }


def convir_infer(model, hwc: np.ndarray, factor: int = 32):
    x = torch.from_numpy(hwc_to_nchw(hwc))
    h, w = int(x.shape[2]), int(x.shape[3])
    H = ((h + factor - 1) // factor) * factor
    W = ((w + factor - 1) // factor) * factor
    if H != h or W != w:
        x = F.pad(x, (0, W - w, 0, H - h), mode="reflect")
    t0 = time.perf_counter()
    with torch.no_grad():
        outs = model(x)
        pred = outs[2][:, :, :h, :w]
    infer_s = time.perf_counter() - t0
    return pred.cpu().numpy(), infer_s


def onnx_infer(session, hwc: np.ndarray, pad_mode: str, factor: int):
    x = hwc_to_nchw(hwc)
    n, c, h, w = x.shape
    ph = (factor - h % factor) % factor
    pw = (factor - w % factor) % factor
    if ph or pw:
        if pad_mode == "reflect":
            x = np.pad(x, ((0, 0), (0, 0), (0, ph), (0, pw)), mode="reflect")
        else:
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


def probe_onnx(model) -> dict:
    dummy = torch.rand(1, 3, 64, 64)
    tmp = OUT / "tmp_convir.onnx"
    rec = {"opset": 17, "ok": False, "error": None}
    try:
        torch.onnx.export(
            model,
            dummy,
            str(tmp),
            opset_version=17,
            input_names=["input"],
            output_names=["out0", "out1", "out2"],
            dynamic_axes={"input": {2: "h", 3: "w"}},
            dynamo=False,
        )
        rec["ok"] = True
        rec["bytes"] = tmp.stat().st_size
    except Exception as exc:  # noqa: BLE001
        rec["error"] = f"{type(exc).__name__}: {exc}"
    if tmp.exists():
        tmp.unlink()
    rec18 = {"opset": 18, "ok": False, "error": None}
    try:
        torch.onnx.export(
            model,
            dummy,
            str(tmp),
            opset_version=18,
            input_names=["input"],
            output_names=["out0", "out1", "out2"],
            dynamo=False,
        )
        rec18["ok"] = True
        rec18["bytes"] = tmp.stat().st_size
    except Exception as exc:  # noqa: BLE001
        rec18["error"] = f"{type(exc).__name__}: {exc}"
    if tmp.exists():
        tmp.unlink()
    return {"opset17": rec, "opset18": rec18}


def slim_rec(rec: dict | None) -> dict | None:
    if rec is None:
        return None
    return {k: v for k, v in rec.items() if k != "hwc"}


def bucket(cases, key, deg=None, kinds=None):
    rows = []
    for c in cases:
        m = c.get(key)
        if not m or not m.get("ok") or m.get("delta_psnr") is None:
            continue
        if kinds and c["kind"] not in kinds:
            continue
        if deg and (c.get("degradation") or {}).get("type") != deg:
            continue
        rows.append(m)
    if not rows:
        return None
    return {
        "n": len(rows),
        "mean_delta_psnr": round(float(np.mean([r["delta_psnr"] for r in rows])), 4),
        "mean_delta_ssim": round(float(np.mean([r["delta_ssim"] for r in rows])), 4),
        "mean_psnr": round(float(np.mean([r["vs_gt"]["psnr"] for r in rows])), 4),
        "clip_ge_50": int(sum(1 for r in rows if r["raw"]["clipPct"] >= 50)),
        "nonfinite": int(sum(1 for r in rows if not r["raw"]["finite"])),
    }


def main() -> int:
    for sub in ("input", "convir", "restormer", "unimotion", "compare"):
        (OUT / sub).mkdir(parents=True, exist_ok=True)

    sha = sha256_file(CONVIR_PKL)
    nbytes = CONVIR_PKL.stat().st_size
    print(f"ConvIR {nbytes} B sha {sha}")

    print("Loading ConvIR…")
    state = torch.load(CONVIR_PKL, map_location="cpu", weights_only=False)
    model = build_net()
    key = "model" if isinstance(state, dict) and "model" in state else None
    sd = state[key] if key else state
    missing, unexpected = model.load_state_dict(sd, strict=True)
    if missing or unexpected:
        raise SystemExit(f"strict load failed missing={missing} unexpected={unexpected}")
    model.eval()
    n_params = sum(p.numel() for p in model.parameters())
    print(f"strict load OK params={n_params}")

    print("ONNX probe…")
    onnx_probe = probe_onnx(model)
    print(json.dumps(onnx_probe, indent=2)[:800])

    print("Loading NAFNet / Restormer / UniMotion ORT CPU…")
    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    naf = ort.InferenceSession(str(NAFNET_ONNX), so, providers=["CPUExecutionProvider"])
    rest = ort.InferenceSession(str(RESTORMER_ONNX), so, providers=["CPUExecutionProvider"])
    uni = ort.InferenceSession(str(UNIMOTION_ONNX), so, providers=["CPUExecutionProvider"])

    manifest = json.loads((QUALITY / "manifest.json").read_text(encoding="utf-8"))
    entries = select_entries(manifest)
    prior = json.loads(FSNET_JSON.read_text(encoding="utf-8")) if FSNET_JSON.exists() else {"cases": []}
    prior_by_id = {c["id"]: c for c in prior.get("cases", [])}
    print(f"quality cases {len(entries)}")

    cases = []
    for i, entry in enumerate(entries, 1):
        eid = entry["id"]
        print(f"[{i}/{len(entries)}] {eid}", flush=True)
        blur, clean, orig = load_case(entry)
        save_png(OUT / "input" / f"{eid}.png", orig)
        row = {
            "id": eid,
            "kind": entry.get("kind"),
            "category": entry.get("category"),
            "degradation": entry.get("degradation"),
            "has_reference": bool(entry.get("has_reference")),
            "size": [entry["height"], entry["width"]],
        }
        prev = prior_by_id.get(eid, {})
        row["nafnet"] = prev.get("nafnet")
        row["fsnet"] = prev.get("fsnet")

        try:
            raw, t = convir_infer(model, blur)
            rec = pack_ok(raw, t, orig, clean)
            save_png(OUT / "convir" / f"{eid}.png", rec["hwc"])
            row["convir"] = slim_rec(rec)
            row["_convir_hwc"] = rec["hwc"]
        except Exception as exc:  # noqa: BLE001
            row["convir"] = pack_fail(exc)
            print("  ConvIR FAIL", row["convir"]["exception"])

        if eid in GAP_IDS:
            try:
                raw, t = onnx_infer(rest, blur, "reflect", 8)
                rec = pack_ok(raw, t, orig, clean)
                save_png(OUT / "restormer" / f"{eid}.png", rec["hwc"])
                row["restormer_dpdd"] = slim_rec(rec)
                row["_rest_hwc"] = rec["hwc"]
            except Exception as exc:  # noqa: BLE001
                row["restormer_dpdd"] = pack_fail(exc)
            try:
                raw, t = onnx_infer(uni, blur, "constant", 16)
                rec = pack_ok(raw, t, orig, clean)
                save_png(OUT / "unimotion" / f"{eid}.png", rec["hwc"])
                row["unimotion"] = slim_rec(rec)
                row["_uni_hwc"] = rec["hwc"]
            except Exception as exc:  # noqa: BLE001
                row["unimotion"] = pack_fail(exc)

        if eid in COMPARE_IDS:
            panels = [("input", orig)]
            if clean is not None and not entry.get("input_is_clean"):
                panels = [("clean", clean)] + panels
            if row.get("convir", {}).get("ok"):
                panels.append(("ConvIR", row["_convir_hwc"]))
            nf_png = ROOT / "docs" / "research" / "fsnet-quality" / "nafnet" / f"{eid}.png"
            fs_png = ROOT / "docs" / "research" / "fsnet-quality" / "fsnet" / f"{eid}.png"
            if nf_png.exists():
                panels.append(("NAFNet", np.asarray(Image.open(nf_png).convert("RGB")).astype(np.float32) / 255.0))
            if fs_png.exists():
                panels.append(("FSNet", np.asarray(Image.open(fs_png).convert("RGB")).astype(np.float32) / 255.0))
            if row.get("_rest_hwc") is not None:
                panels.append(("Restormer", row["_rest_hwc"]))
            if row.get("_uni_hwc") is not None:
                panels.append(("Uni64", row["_uni_hwc"]))
            sheet(panels, OUT / "compare" / f"{eid}.png")

        for k in list(row):
            if k.startswith("_"):
                del row[k]
        cases.append(row)

    (OUT / "cases_partial.json").write_text(json.dumps(cases, indent=2), encoding="utf-8")
    print("saved cases_partial.json")

    print("Performance ladder…")
    perf = []
    for size, mid in ((128, "perf_128"), (256, "perf_256"), (384, None)):
        rec = {"size": [size, size]}
        try:
            if mid:
                e = next(x for x in manifest["entries"] if x["id"] == mid)
                img = read_hwc(e["blurred_f32"], size, size)
            else:
                rng = np.random.default_rng(20261208)
                img = rng.random((size, size, 3), dtype=np.float32)
            _ = convir_infer(model, img)
            _ = onnx_infer(naf, img, "constant", 16)
            rss0 = rss_mb()
            peak = rss0
            t_cv, t_nf = [], []
            for _rep in range(2):
                _, t = convir_infer(model, img)
                t_cv.append(t)
                peak = max(peak, rss_mb())
                _, t = onnx_infer(naf, img, "constant", 16)
                t_nf.append(t)
                peak = max(peak, rss_mb())
            rec.update(
                {
                    "ok": True,
                    "convir_pytorch_cpu_s": [round(x, 4) for x in t_cv],
                    "nafnet_ort_cpu_s": [round(x, 4) for x in t_nf],
                    "convir_mean_s": round(float(np.mean(t_cv)), 4),
                    "nafnet_mean_s": round(float(np.mean(t_nf)), 4),
                    "rss_before_mb": round(rss0, 1),
                    "rss_peak_mb": round(peak, 1),
                }
            )
            print(f"  {size}: ConvIR {rec['convir_mean_s']}s  NAFNet {rec['nafnet_mean_s']}s")
        except Exception as exc:  # noqa: BLE001
            rec.update({"ok": False, "exception": f"{type(exc).__name__}: {exc}"})
            print(f"  {size}: FAIL {rec['exception'][:180]}")
        perf.append(rec)

    report = {
        "stage": "7.4",
        "lpips": "not available (package not installed; no new dependency added)",
        "convir": {
            "file": str(CONVIR_PKL.relative_to(ROOT)).replace("\\", "/"),
            "sha256": sha,
            "bytes": nbytes,
            "params": n_params,
            "runtime": "PyTorch 2.9.0+cpu",
            "pad": "reflect ×32",
            "output_index": 2,
            "drive_id": "1dTk7VwPwcYR9LlZ-R72E5sYa7WicZhCh",
            "onnx_probe": onnx_probe,
        },
        "reused": {
            "fsnet_quality_json": "docs/research/fsnet-quality/results.json",
            "nafnet": prior.get("nafnet"),
            "fsnet": prior.get("fsnet"),
        },
        "n_cases": len(cases),
        "summary": {
            "motion_convir": bucket(cases, "convir", deg="motion"),
            "motion_nafnet": bucket(cases, "nafnet", deg="motion"),
            "motion_fsnet": bucket(cases, "fsnet", deg="motion"),
            "near_sharp_convir": bucket(cases, "convir", kinds={"near_sharp"}),
            "near_sharp_nafnet": bucket(cases, "nafnet", kinds={"near_sharp"}),
            "near_sharp_fsnet": bucket(cases, "fsnet", kinds={"near_sharp"}),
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
