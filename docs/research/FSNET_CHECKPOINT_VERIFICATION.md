# Stage 7.3A — FSNet Checkpoint Acquisition and Verification

**Date:** 2026-12-08  
**Scope:** Acquire and verify official FSNet pretrained weights. Research only — **no** ONNX export, production adapter, Worker, engine, or UI changes. NAFNet and Restormer artifacts untouched.  
**Host:** AMD Ryzen 7 3700U · Windows · PyTorch 2.9.0+cpu · einops 0.8.1

---

## Verdict

### Motion (GoPro) — **VERIFIED WITH RISKS**

Official `models/gopro.pkl` was downloaded from the author’s Drive folder, hashed, strictly loaded into the official `Motion_deblurring` architecture, and smoked on square, non-square, and odd sizes. Outputs are finite and spatially matched. This is **not** a production method.

### Defocus (DPDD) — **NOT ACQUIRED**

A DPDD *score* in the README is **not** a downloadable checkpoint. No official defocus weight exists in the GitHub tree or in Drive `models/`. Issue [#10](https://github.com/c-yn/FSNet/issues/10) requesting defocus code is unanswered. **No substitute was used.**

Do **not** start ONNX export or engine registration from this stage.

---

## 1. Repository audit

**Repo:** https://github.com/c-yn/FSNet  
**HEAD pin:** `07962e1c7929106b3e6b25be87c67e0a6e0c86cf` (2025-02-05)  
**Code license:** MIT, Copyright (c) 2023 Yuning Cui (`LICENSE` blob `aa2c099e…`)

### Layout (no Defocus directory)

| Path | Role |
|------|------|
| `Motion_deblurring/` | GoPro/HIDE eval + train. `models/FSNet.py`, `models/layers.py`, `eval.py` |
| `Dehazing/` | ITS / OTS |
| `Desnowing/` | CSD / SRRS / Snow100K |
| `LICENSE` | MIT |
| *Defocus / DPDD code* | **Absent** |

### Motion_deblurring inference contract (`eval.py`)

- `torch.load(test_model)` → `state_dict['model']`
- `model.eval()`
- Reflect-pad H, W to a **multiple of 8**
- `pred = model(input)[2]` (full-resolution head of a 3-scale MIMO output)
- Crop to original H×W
- `clamp(pred, 0, 1)` before metrics / save
- RGB float **[0, 1]** (`torchvision` `ToTensor`)

`main.py` default `model_save_dir` is `results/FSNet/GoPro/`. Training writes `model.pkl` / `Best.pkl` / `Final.pkl` with the same `'model'` key.

FFT appears **only in the training loss** (`train.py` `torch.fft.fft2`). The forward graph has **no FFT**.

### Official checkpoint links

All evaluation READMEs (`Motion_deblurring`, `Dehazing`, `Desnowing`) point at **one** Drive folder:

https://drive.google.com/drive/folders/1bZb9L660t4jL2wAqr23iTg6eyAnCuUBt?usp=sharing

Author-posted Baidu mirror (issue #12, dehaze context): `https://pan.baidu.com/s/1oLr95zvKuSk673oDKcq6Nw?pwd=s3su` — **not used**.

**Drive listing (gdown, 2026-12-08), `models/`:**

| File | Drive id | Task (by name) |
|------|----------|----------------|
| **gopro.pkl** | `1UtkaS3uifxgwudXzvbtTSEsUZtJOmt2I` | **Motion / GoPro — acquired** |
| rsblur.pkl | `1uirl2N-CI10rFMfkSY0kaWIK0YZGiMvG` | Motion / RSBlur — **not downloaded** (out of 7.3A required set) |
| its.pkl, ots.pkl, dense.pkl, nhhaze.pkl, nhr.pkl, haze4k-fsnet.pkl, CSD-s.pkl, Snow100K-s.pkl, `*-s.pkl` | (listed) | Dehaze / desnow — not in scope |

**Drive `results/`:** zip archives of **visual outputs**, including `DPDD.zip` (`1nEjVz3Pd_oqJAEfvpsm5DC8UTFONvelj`). That is **not** a `state_dict`.

Hugging Face search for official FSNet GoPro weights: **empty**. Unofficial SFNet (ICLR 2023 predecessor) mirrors must not be used.

---

## 2. Acquired checkpoint

| Field | Value |
|-------|--------|
| Filename | `gopro.pkl` (unmodified) |
| Path | `vendor/models/fsnet/gopro.pkl` |
| Bytes | **53,531,557** |
| SHA-256 | `565efc0c9691efd28ac07a10f6540321e7b1db1301e940ee1306f59c156fa876` |
| Source folder | official Results Drive folder (README “Download the model”) |
| File URL | https://drive.google.com/file/d/1UtkaS3uifxgwudXzvbtTSEsUZtJOmt2I/view |
| Drive path | `models/gopro.pkl` |
| Top-level keys | `{'model': …}` only (eval-style; no optimizer) |
| Tensors | **1012** |
| `state_dict` numel | **13,278,965** |
| `nn.Parameter` count after load | **13,275,689** (buffers = BN running stats) |
| Intro | `feat_extract.0.main.0.weight` **(32, 3, 3, 3)** |
| Outro | `feat_extract.5.main.0.weight` **(3, 32, 3, 3)** |
| Strict `load_state_dict` | **OK** into `FSNet(num_res=16, base_channel=32)` |
| Training task | GoPro motion deblurring |
| Code license | MIT |
| Weight terms | **No separate TOU** found. Author-hosted in the official folder. Research copy retains MIT `LICENSE` + `NOTICE.md`. Not legal advice. |

Identity script: `python scripts/fsnet/verify_checkpoint.py` → `vendor/models/fsnet/verify.json`.

---

## 3. Defocus DPDD — missing asset (honest)

| Check | Result |
|-------|--------|
| README table DPDD single 26.22 / 0.811 | **REPORTED** paper/README only |
| GitHub `Defocus*` / `DPDD*` directory | **None** |
| Drive `models/*dpdd*` / `*defocus*` | **None** |
| Drive `results/DPDD.zip` | Visual results zip, **not** weights |
| Issue #10 “code of defocus deblur” | Open, **0 comments** |
| Unofficial substitutes | **Not used** |

**Blocker:** cannot verify defocus provenance. Stage 7.3A stops without a DPDD file.

---

## 4. Architecture (Motion_deblurring)

Pinned copies: `scripts/fsnet/{FSNet.py,layers.py}` and `vendor/models/fsnet/` (byte-identical to GitHub raw; SHA in `SHA256SUMS`).

### Structure

Three-scale U-Net (MIMO-style): encoder `EBlock1` (nested `Unet`) + two `EBlock`s; decoder two `DBlock`s + `DBlock1`; FAM/SCM fusion from half- and quarter-resolution copies of the input. Residual add on each scale. `base_channel=32`, `num_res=16`.

### Problematic ops (for later ONNX/WASM — **not exported this stage**)

| Op | Where | Risk |
|----|--------|------|
| `nn.AdaptiveAvgPool2d(1)` | `dynamic_filter.ap` | Global pool → ONNX `GlobalAveragePool`; **tile-unsafe** |
| Custom `AvgPool2d(base_size=80)` | `Gap`, `SFconv`, `Patch_ap` | Window pool scaled from `train_size=(1,3,256,256)`; **tile-unsafe**; **caches `kernel_size` after first forward** |
| `F.unfold` | `dynamic_filter` | ONNX `im2col`; `col2im` failed opset 17/18 in Stage 7.2 probe |
| `nn.Softmax` | `dynamic_filter.act` (`dim=-2`), `SFconv` | Exportable; WASM cost |
| `nn.InstanceNorm2d(affine=True)` | `SCM` | Per-tensor H×W stats; **tile-unsafe** |
| `nn.BatchNorm2d` | `dynamic_filter.bn` | Use `eval()` running stats |
| `einops.rearrange` | `Patch_ap` | Needs even H/W at that tensor (input pad ×8 covers this) |
| `F.upsample` (deprecated) | nested `Unet` | Works on PyTorch 2.9; ONNX would use Resize |
| `F.interpolate(..., scale_factor=0.5)` | `FSNet.forward` SCM pyramid | Needs even H/W — official pad ×8 |
| FFT | **training loss only** | Not in inference |

**Tiling:** do not tile. GAP + window pool + InstanceNorm are the same class of failure as NAFNet SCA.

### Dynamic size / padding

Official: reflect-pad to **×8**, crop after. Nested stride-2 and `Patch_ap` `patch_size=2` require even dimensions at several scales; ×8 is sufficient.

**AvgPool2d cache:** `kernel_size` is `None` until the first forward, then stored from the current H×W vs 256. Sequential mixed sizes would reuse the first window. Official GoPro eval is one resolution. Smoke resets `kernel_size = None` between cases **without editing** `layers.py`. Any future session with mixed sizes must do the same or rebuild the module.

### Full-frame practicality (PyTorch CPU, this host)

256² smoke **~5.5 s**. Memory was not a limiter at 256. 1024² was **not** run (out of smoke scope). Window pooling and unfold make large frames heavier than a plain conv U-Net of the same width. Full-frame is **plausible** in PyTorch; WASM remains blocked until unfold/GAP are addressed in a later stage.

---

## 5. PyTorch smoke test (MEASURED)

Script: `scripts/fsnet/smoke_infer.py`  
JSON: `docs/research/fsnet/smoke.json`  
PNGs: `docs/research/fsnet/smoke/*__input.png` / `*__output.png`

Protocol: official pad / output[2] / crop. Raw min/max **unclamped**; PNG clamp [0,1]. `model.eval()`. AvgPool cache reset per case.

| Case | In | Pad | Out | Raw range | Finite | Time |
|------|----|-----|-----|-----------|--------|-----:|
| square_64 | 64×64 | 64×64 | 64×64 | [0.163, 1.016] | yes | 3.02 s |
| square_128 | 128×128 | 128×128 | 128×128 | [0.146, 1.085] | yes | 1.30 s |
| nonsquare_96x80 | 96×80 | 96×80 | 96×80 | [0.140, 1.021] | yes | 0.95 s |
| odd_63 | 63×63 | 64×64 | 63×63 | [0.155, 0.981] | yes | 0.52 s |
| odd_nonsquare_100x81 | 100×81 | 104×88 | 100×81 | [0.159, 0.974] | yes | 0.83 s |
| square_256 | 256×256 | 256×256 | 256×256 | [0.146, 1.014] | yes | 5.52 s |
| real_img0_as_is | 256×256 | 256×256 | 256×256 | [−0.023, 1.023] | yes | 5.58 s |

No NaN/Inf. Shape matched in every case. Mild overshoot above 1 is consistent with official post-clamp.

**Visual (smoke only, not a quality gate study):** `real_img0` (smooth Windows wallpaper that **destroyed** NAFNet-w32) remains a coherent blue field under FSNet — no rainbow lattice. That is **not** permission to replace NAFNet; it is a provenance/smoke observation. Full LumaTrace quality is a later stage.

---

## 6. Isolation

| Item | Status |
|------|--------|
| `core/adapters`, Workers, `engine.js`, UI | Unchanged |
| NAFNet / Restormer vendor files | Unchanged |
| ONNX export | **Not attempted** |
| Default `npm test` | Unchanged (dedicated `test:fsnet:checkpoint` only) |

---

## 7. Scripts and vendor

```text
python scripts/fsnet/verify_checkpoint.py
python scripts/fsnet/smoke_infer.py
node tests/fsnet-checkpoint-verify.mjs
```

`vendor/models/fsnet/`: `gopro.pkl`, `LICENSE`, `NOTICE.md`, `MODEL_CARD.md`, `SHA256SUMS`, `FSNet.py`, `layers.py`, `verify.json`.

---

## 8. Blockers / next (not started)

1. **No official DPDD checkpoint** — do not invent one.
2. ONNX still blocked by `unfold` / GAP (Stage 7.2 probe); export is **out of 7.3A**.
3. Quality vs NAFNet on the full LumaTrace fixture set — later stage.
4. Mixed-size `AvgPool2d` cache must be handled in any future session.
5. `rsblur.pkl` is an extra official motion weight; not required for 7.3A.

**Stop after Stage 7.3A.**
