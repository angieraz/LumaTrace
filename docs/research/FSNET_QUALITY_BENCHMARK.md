# Stage 7.3B — FSNet GoPro vs NAFNet-GoPro-width32 Quality Benchmark

**Date:** 2026-12-08  
**Scope:** Research only. **No** ONNX export, production adapter, Worker, engine, UI, routing, or weight changes. NAFNet and Restormer artifacts untouched.  
**Host:** AMD Ryzen 7 3700U · Windows · PyTorch 2.9.0+cpu · onnxruntime 1.23.2 `CPUExecutionProvider` · scikit-image PSNR/SSIM  
**Script:** `scripts/fsnet/run_quality_benchmark.py`  
**Artifacts:** `docs/research/fsnet-quality/` (`results.json`, `input/`, `fsnet/`, `nafnet/`, `compare/`)

Evidence labels:

| Label | Meaning |
|-------|---------|
| **MEASURED** | Produced on this machine in Stage 7.3B |
| **REPORTED** | Paper / README / prior LumaTrace stage; not re-run here |
| **NOT VERIFIED** | Not measured in this stage |

---

## Verdict

### RESEARCH ONLY — do not replace NAFNet

Official FSNet GoPro (`vendor/models/fsnet/gopro.pkl`) **does** improve several motion cases relative to NAFNet-GoPro-width32, and it **does not** produce NAFNet’s rainbow-lattice blow-up on `real_img0` / `real_img13`. It is **not** a safer general photograph restorer:

1. **Strong motion is mixed.** On kernel length 21, FSNet’s mean ΔPSNR is **−0.49 dB** vs NAFNet **−2.76 dB** — the gap is mostly NAFNet exploding on vegetation, not uniformly better restoration. On real photographs with recorded motion (`photo_img1`, `photo_img100`) the two models are a near-tie.
2. **Safer against lattice, not safer overall.** FSNet keeps `real_img0` structurally coherent. On `real_img13` it avoids the lattice but **invents wavy sky texture**. Near-sharp high-frequency content (**text, periodic texture**) can explode under FSNet while NAFNet stays stable (texture) or also explodes (text).
3. **FSNet does not clear NAFNet’s product bar.** It solves the catastrophic `real_img0` class and some Gaussian stress blow-ups, then introduces different failure modes that would still need gates.
4. **Not suitable for ONNX/WASM work yet.** Stage 7.2 already **MEASURED** `unfold`/`col2im` export failure; GAP / InstanceNorm / Softmax remain tiling-unsafe; `AvgPool2d` caches `kernel_size` across sizes. Quality here does not justify starting that rewrite.

**Do not export ONNX. Do not register a method. Do not auto-route between FSNet and NAFNet. Keep existing NAFNet gates.**

---

## 1. Models and inference contracts

| | FSNet GoPro | NAFNet-GoPro-width32 |
|--|-------------|----------------------|
| Weights | `vendor/models/fsnet/gopro.pkl` | `vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx` |
| SHA-256 | `565efc0c9691efd28ac07a10f6540321e7b1db1301e940ee1306f59c156fa876` (Stage 7.3A) | `4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936` |
| Runtime this stage | PyTorch CPU | onnxruntime 1.23.2 CPU (same ONNX graph as production WASM) |
| Pad | reflect, multiple of **8** | zero, multiple of **16** |
| Crop | original H×W | original H×W |
| Range | RGB float [0, 1]; clamp only for PNG/metrics | RGB float [0, 1]; clamp only for PNG/metrics |
| Official head | **`output[2]`** (full resolution) | single output |

Source images were **not** resized to flatter either model. Fixtures are the existing LumaTrace 256×256 research set from `docs/research/nafnet-quality/`.

NAFNet was run through **CPU ORT**, not WASM, so both models share this host. Prior WASM NAFNet motion mean ΔPSNR (**REPORTED** Stage 5.2C ≈ −0.67 dB) matches this CPU run’s motion mean **−0.6688 dB**.

LPIPS: **not run**. The package is not installed; no new dependency was added.

---

## 2. Which FSNet output is official?

FSNet’s MIMO U-Net returns **three** tensors. On `synth_landscape_motion_L15_A30` (256×256), bilinear-upsampled vs ground truth:

| Head | Native size | PSNR | SSIM | Official `eval.py` |
|------|-------------|------|------|--------------------|
| `[0]` | 64×64 | 33.48 | 0.9575 | no |
| `[1]` | 128×128 | 35.15 | 0.9645 | no |
| **`[2]`** | **256×256** | **36.61** | **0.9674** | **yes** (`pred = model(input)[2]`) |

**MEASURED:** `[2]` is the only full-resolution head and scores highest. All quality numbers below use `[2]`. Head PNGs: `fsnet-quality/compare/fsnet_head{0,1,2}_landscape_L15.png`.

A research-only `AvgPool2d.kernel_size = None` reset was applied **between** mixed-size forwards (Stage 7.3A smoke). `layers.py` was not edited.

---

## 3. Dataset

56 identical cases for both models, selected from the NAFNet quality manifest plus three near-sharp feeds of the clean images:

| Kind | n | Ground truth? | Coverage |
|------|---|----------------|----------|
| Synthetic motion | 24 | yes | landscape / building / text / texture / vegetation / natural; lengths 9, 15, 21, 17; angles 0°, 30°, 90°, 135° |
| Synthetic Gauss / defocus stress | 3 | yes | `texture` σ=2.0, `building` σ=3.5, `landscape` disk r=5 |
| Photo + recorded kernels | 21 | yes | `photo_img1/2/100/102` motion, `img3` Gaussian, `img4` defocus; `realish_*` shake / moving / soft on the five real crops |
| Real photographs as-is | 5 | **no** | `real_img0`, `real_img13`, `real_img101`, `real_img104`, `real_img10` |
| Near-sharp | 3 | yes (input = clean) | landscape, text, texture |

**No PSNR/SSIM/LPIPS was invented for the five real as-is photographs.** Those rows are visual + stability only.

---

## 4. Run health

| Check | FSNet | NAFNet |
|-------|-------|--------|
| Exceptions | **0 / 56** | **0 / 56** |
| NaN / Inf | **0** | **0** |
| Motion clip ≥ 50% | **0 / 38** | **3 / 38** |
| Near-sharp clip ≥ 50% | **2 / 3** | **1 / 3** |

All outputs were finite. Extreme values exist (see §7) but never NaN/Inf.

---

## 5. Metrics where ground truth exists

PSNR/SSIM on images clamped to [0, 1]. Δ = restored − blurred (or restored − clean for near-sharp). `delta_psnr` is **−inf** on near-sharp because skimage PSNR of identical clean-vs-clean is Inf; use absolute PSNR there.

### 5.1 Motion (n = 38 referenced motion rows)

| Model | Mean PSNR | Mean ΔPSNR | Mean ΔSSIM | PSNR wins vs other | clip ≥ 50% |
|-------|-----------|------------|------------|--------------------|------------|
| **FSNet** | 26.33 | **+1.153** | **+0.0345** | **20** | 0 |
| **NAFNet** | 24.51 | −0.669 | −0.005 | 18 | 3 |

FSNet’s mean lead is **not** a uniform restoration win. NAFNet’s mean is pulled down by three lattice explosions (`realish_img0_*`, `synth_vegetation_motion_L21_A90`). On categories where NAFNet stays in-range it is often equal or better.

### 5.2 Motion by kernel length (synthetic only, n = 6 per length)

| Length | FSNet mean ΔPSNR | NAFNet mean ΔPSNR | FSNet PSNR wins |
|--------|------------------|-------------------|-----------------|
| L9 (mild) | **−1.181** | **+0.468** | 4 / 6 |
| L15 | +1.565 | **+2.282** | 3 / 6 |
| L17 | **+1.967** | +1.820 | 5 / 6 |
| L21 (strong) | **−0.488** | −2.755 | 3 / 6 |

**Mild motion:** NAFNet is the better restorer on average. FSNet’s L9 mean is wrecked by `synth_text_motion_L9_A0` (ΔPSNR **−10.04**, clip 47%).  
**Strong motion (L21):** FSNet is more **stable**. NAFNet vegetation L21 is a lattice (ΔPSNR **−20.67**, clip 93.5%). On landscape L21 FSNet is +0.60 vs NAFNet −0.63. On building and natural L21, NAFNet still scores higher when it does not explode.

### 5.3 Real-photograph motion with ground truth

| Case | FSNet PSNR (Δ) | NAFNet PSNR (Δ) |
|------|----------------|-----------------|
| `photo_img1_motion` | 29.31 (**+3.84**) | **29.33 (+3.86)** |
| `photo_img2_motion` | **33.30 (+2.72)** | 31.95 (+1.37) |
| `photo_img100_motion` | **28.96 (+3.45)** | 28.72 (+3.20) |
| `photo_img102_motion` | 23.99 (+1.22) | **25.56 (+2.80)** |
| `realish_img104_shake` | **33.87 (+9.50)** | 33.73 (+9.36) |
| `realish_img104_moving` | 31.81 (+5.68) | **33.56 (+7.42)** |
| `realish_img13_moving` | 31.10 (−1.03) | **35.52 (+3.39)** |
| `realish_img0_shake` | **42.24 (−0.21)** | 3.79 (−38.66) lattice |

On **natural photos that NAFNet already handles**, the two models are close; NAFNet often edges FSNet on `realish_*` moving/soft kernels. FSNet’s headline motion mean is largely “did not explode on the Windows wallpaper family.”

### 5.4 Near-sharp (input = clean)

| Case | FSNet PSNR / SSIM / clip | NAFNet PSNR / SSIM / clip |
|------|--------------------------|---------------------------|
| landscape | **42.21 / 0.990 / 0.00%** | 34.09 / 0.981 / 0.34% |
| text | 5.24 / 0.090 / **80.3%** | 4.93 / 0.023 / **92.5%** |
| texture | 5.03 / 0.011 / **72.9%** | **37.46 / 0.973 / 0.02%** |

Smooth near-sharp landscape: FSNet is the conservative model (sun stays round; NAFNet smears it). Periodic texture and high-contrast text: **FSNet is destructive.**

### 5.5 Gaussian / defocus stress (not the training task)

| Case | FSNet PSNR (Δ) | NAFNet PSNR (Δ) |
|------|----------------|-----------------|
| `synth_texture_gauss_s2.0` | **25.18 (−0.26)** | 4.33 (−21.11) lattice |
| `synth_building_gauss_s3.5` | **16.34 (+0.17)** | 5.73 (−10.44) lattice |
| `synth_landscape_defocus_r5` | **35.56 (+2.78)** | 34.76 (+1.98) |
| `photo_img3_gaussian` | **23.86 (−0.05)** | 23.38 (−0.53) |
| `photo_img4_defocus` | 35.78 (+1.10) | **36.15 (+1.47)** |

FSNet does **not** magically invert Gaussian blur, but it usually stays numerically in-range where NAFNet’s GoPro graph detonates.

---

## 6. Real photographs without ground truth (visual only)

No numerical quality score is assigned. Clip % and color L1 vs input are stability, not quality.

### `real_img0` — smooth Windows wallpaper (NAFNet’s known lattice case)

| | Clip | Raw range | Color L1 vs input |
|--|------|-----------|-------------------|
| FSNet | 2.80% | [−0.023, 1.031] | 0.0025 |
| NAFNet | **97.83%** | **[−126.5, 116.2]** | 1.18 |

**Visual:** FSNet keeps the blue field and window logo. Slight flattening of the gradient; no rainbow lattice. NAFNet is the same high-frequency lattice documented in Stage 5.2C / 7.2.  
**Call:** FSNet **solves** this NAFNet failure. Sheets: [`compare/real_img0_as_is.png`](fsnet-quality/compare/real_img0_as_is.png).

### `real_img13` — night sky, tent, trees

| | Clip | Raw range | Color L1 vs input |
|--|------|-----------|-------------------|
| FSNet | 0.14% | [−0.074, 0.950] | 0.0003 |
| NAFNet | **95.89%** | **[−51.8, 60.8]** | 1.11 |

**Visual:** FSNet preserves tent, trees, horizon, and mean color. The **Milky Way is overwritten with oily ripple / brush-stroke texture** that is not in the source. NAFNet is lattice.  
**Call:** lattice **solved**; a **new invented-texture failure** appears. Sheets: [`compare/real_img13_as_is.png`](fsnet-quality/compare/real_img13_as_is.png).

### `real_img101` — airplane window, ocean, clouds

Both outputs stay structurally intact and close to the source (FSNet clip 2.13%, NAFNet 1.46%). FSNet color L1 0.0054 vs NAFNet 0.0002. Mild extra smoothing on FSNet, not a blow-up. Sheet: [`compare/real_img101_as_is.png`](fsnet-quality/compare/real_img101_as_is.png).

### `real_img104` — mountain above clouds (already sharp)

Both look like the input. Clip 1.77% (FSNet) vs 0.58% (NAFNet). No lattice, no obvious ripple at this resolution. **Neither model should be run on this class in production**; NAFNet’s existing gates are the right instinct.

### `real_img10` — tulips, shallow depth of field

Both remain photographic. Clip 2.12% vs 3.48%. FSNet is slightly more painterly on petal edges; NAFNet is slightly closer to the source. Optical defocus is **not** FSNet GoPro’s job and was not recovered.

---

## 7. Stability and artifacts

### Lattice / checkerboard

- **NAFNet:** classic rainbow lattice on `real_img0`, `real_img13`, all `realish_img0_*`, `synth_texture_gauss_s2.0`, `synth_building_gauss_s3.5`, `synth_vegetation_motion_L21_A90`, `near_sharp_text`. Matches Stage 5.2C.
- **FSNet:** **no** NAFNet-style lattice on those photographs. Different explosions: grainy / oil-slick noise on `near_sharp_text`, `near_sharp_texture`, `synth_text_motion_L9_A0` (raw range about **[−625, 562]** on near-sharp text).

### Detail destruction / invented structure

| Pattern | FSNet | NAFNet |
|---------|-------|--------|
| Smooth near-sharp field (`real_img0`, landscape sun) | mostly preserved | lattice or smeared sun |
| Night sky (`real_img13`) | **ripple / streak invention** | lattice |
| Periodic texture (near-sharp) | **destroyed** | preserved |
| Fine text (mild motion or near-sharp) | **often destroyed** | mild motion OK; near-sharp explodes |
| Vegetation L21 | vertical streaks, still green | lattice |

### Color shift

On stable real photos, both models keep mean RGB within a few thousandths. Color L1 jumps above 1.0 only when the output is a lattice or a numerical explosion (NAFNet `real_img0`/`13`; FSNet near-sharp text/texture).

### Clipping

Mean clip by kind:

| Kind | FSNet | NAFNet |
|------|-------|--------|
| synthetic | 3.3% | 12.0% |
| photo_synthetic | 1.9% | 15.3% |
| real_noref | **1.8%** | **39.9%** |
| near_sharp | **51.1%** | 31.0% |

FSNet is the more clipped model on **near-sharp high-frequency** inputs; NAFNet is the more clipped model on **smooth / Gaussian / wallpaper** inputs.

---

## 8. Performance (identical host)

Two timed forwards after one warmup. Peak RSS is the **shared Python process** (both models loaded).

| Size | FSNet PyTorch CPU | NAFNet ORT CPU | RSS before → peak |
|------|-------------------|----------------|-------------------|
| 128×128 | **1.47 s** | 0.22 s | 1036 → 1071 MB |
| 256×256 | **5.96 s** | 0.93 s | 1019 → 1049 MB |
| 384×384 | **12.88 s** | 1.99 s | 1522 → 1550 MB |

FSNet is about **6.4–6.6×** slower than NAFNet on this CPU ORT path at every size. This is **not** a WASM number. Production NAFNet WASM at 256² was **REPORTED** ~5–7 s in earlier stages; an FSNet WASM graph, if it existed, would be slower than 6 s, not faster.

---

## 9. Answers to the stage questions

### Which model wins on strong motion blur?

**FSNet on stability; not a clean quality win.** Mean ΔPSNR at L21 favors FSNet because NAFNet detonates on vegetation. On strong **photographs** (`photo_img1`, `photo_img100`) the two restorations are visually similar and within 0.3 dB. NAFNet still wins several strong synthetic categories when it stays in-range (building L21, natural L21).

### Which is safer on real photographs?

**Neither is unconditionally safe.** FSNet is safer against the **lattice class** (`real_img0`, `real_img13`, `realish_img0_*`). NAFNet is safer on **already-sharp periodic texture** and, on `real_img101`/`104`/`10`, at least as conservative. FSNet’s `real_img13` ripples would still be a product defect.

### Does FSNet solve NAFNet’s problematic cases?

| NAFNet problem | FSNet |
|----------------|-------|
| `real_img0` lattice | **Yes** — coherent wallpaper |
| `real_img13` lattice | **Partial** — no lattice; new sky ripples |
| `realish_img0_*` lattice | **Yes** — PSNR ~42, slight negative Δ |
| Gaussian stress lattice | **Yes** numerically; little actual deblur |
| `near_sharp_text` lattice | **No** — both explode |
| Mild-motion over-sharpen / smear | **No** — FSNet worse on L9 mean and on text L9 |

### Does FSNet introduce different failure modes?

**Yes.**

1. High-frequency **near-sharp texture explosion** (NAFNet preserves this fixture).
2. **Mild-motion text explosion** (`synth_text_motion_L9_A0`).
3. **Ripple / painterly streaks** on night sky (`real_img13`) and vegetation.
4. **Wrong MIMO head** if a later exporter took `output[0]` or `[1]`.
5. **`AvgPool2d` kernel cache** across mixed spatial sizes (research workaround only).

### Is FSNet suitable for future ONNX/WASM work?

**Not yet.** Independent of quality:

- Stage 7.2 **MEASURED** `unfold`/`col2im` **fails** ONNX opset 17 and 18.
- GAP, InstanceNorm, and Softmax are the same **tiling-unsafe** family as NAFNet SCA, without a verified rewrite.
- Dynamic `AvgPool2d.kernel_size` is graph-hostile.
- Forward has **no FFT** (FFT is train-loss only) — that part is not the blocker.

Even if `unfold` were rewritten, this benchmark would still require **new gates** (near-sharp text/texture, ripple) and would **not** show a consistent photograph win on the cases NAFNet already accepts. Starting ONNX export from 7.3B is not justified.

---

## 10. What this stage did not do

- No ONNX export, no WASM FSNet graph, no Worker, no UI, no engine registration, no automatic routing.
- No change to NAFNet weights, preprocess, or quality gates.
- No official GoPro / HIDE / RealBlur rescore (datasets not vendored). Published FSNet GoPro **33.29 dB** remains **REPORTED** only and is **not** comparable to these 256×256 LumaTrace fixtures.
- No LPIPS.
- No DPDD / defocus FSNet checkpoint (still missing; Stage 7.3A).

---

## 11. Deliverables

| Path | Contents |
|------|----------|
| [`docs/research/FSNET_QUALITY_BENCHMARK.md`](FSNET_QUALITY_BENCHMARK.md) | This report |
| [`docs/research/fsnet-quality/results.json`](fsnet-quality/results.json) | Machine-readable heads, 56 cases, raw min/max/clip, PSNR/SSIM, color shift, timings, perf ladder |
| `docs/research/fsnet-quality/input/` | Original (or clean-as-input) PNG, 56 files |
| `docs/research/fsnet-quality/fsnet/` | FSNet `output[2]` PNG, 56 files |
| `docs/research/fsnet-quality/nafnet/` | NAFNet PNG, 56 files |
| `docs/research/fsnet-quality/compare/` | Side-by-side sheets (key cases + three MIMO heads) |

Re-run (research only): `python scripts/fsnet/run_quality_benchmark.py`

---

## 12. Stop

**Stage 7.3B complete.** Next work (ONNX probe, unfold rewrite, routing, production method) is a **later stage** and is **not** approved by these results. Keep NAFNet-GoPro-width32 with existing gates as the motion path.
