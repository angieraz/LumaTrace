# LumaTrace — Technical System Overview

**Document type:** implementation audit (source of truth: current codebase)  
**Project:** LumaTrace `0.2.0` (`package.json`)  
**Academic context:** methods and tools for image quality enhancement  
**Scope:** production application only. Research models that are not registered in the UI/engine are listed as out of scope, not as features.

**Documentation discrepancy:** `README.md` and `docs/architecture.md` still describe Stage 2 (no neural models, no Web Workers, CLAHE not in the UI). The implementation has since added OpenCV methods, Real-ESRGAN ×4, NAFNet deblurring, Workers, and reference-free quality metrics. This overview follows the **running code**.

---

## 1. General Overview of LumaTrace

LumaTrace is a **fully client-side** browser application for conventional and neural image enhancement. There is no application backend and no remote inference API. Images stay in the browser: upload, analysis, enhancement, comparison, and export all run locally.

The system is structured as:

| Layer | Location | Role |
| --- | --- | --- |
| Presentation | `frontend/` | Ukrainian UI: upload, method selection, Compare, Export |
| Engine | `core/engine.js`, `registry.js`, `pipeline.js`, `result.js` | Method registry, sequential pipeline, standardized results |
| Algorithms | `core/methods/`, `core/enhance.js` | Classical and neural processors |
| Runtimes | `vendor/opencv/`, `vendor/onnxruntime/`, `vendor/models/` | OpenCV.js 5.0.0, ONNX Runtime Web 1.31.1, ONNX weights |
| Workers | `core/workers/` | Isolated inference for AI Upscale and AI Deblurring |
| Quality | `core/quality/` | Reference-free metrics, NAFNet safety gates, textual analysis |
| Tests | `tests/`, `scripts/` | Node unit tests, Playwright smoke, model/runtime verification |

Purpose in the academic setting: a single, inspectable prototype that combines **classical pixel operations**, **OpenCV.js** methods, and **two production neural models**, plus a **reference-free** before/after diagnostic layer.

---

## 2. System Architecture

### 2.1 Frontend

`frontend/index.html` + `frontend/css/app.css` + `frontend/js/app.js` (vanilla HTML/CSS/JavaScript, no bundler, no SPA framework). Core modules are loaded as classic `<script>` tags onto a shared `window.LumaTrace` object. The UI wraps `LumaTrace.getDefaultEngine()`.

Four workspace pages:

1. **Upload** — file picker and drag-and-drop; statistical brightness/contrast/saturation; Auto recommendation.
2. **Methods** — method cards, per-method parameter panels, Apply, AI progress/cancel.
3. **Compare** — split slider and side-by-side views; Quality Metrics table; automatic analysis.
4. **Export** — PNG / JPEG / WEBP download of the processed canvas only.

UI language is Ukrainian. Method cards for OpenCV/AI also carry English technical names (CLAHE, Median Filter, AI Upscale ×4, NAFNet-GoPro-width32).

`app.js` holds session state (`original` `HTMLImageElement`, `processed` canvas, `lastResult`, selected method). It never mutates the source image element; enhancement always writes a new canvas.

### 2.2 Core processing modules

| Module | Responsibility |
| --- | --- |
| `image-io.js` | MIME/extension validation; object-URL tracking |
| `analysis.js` | Downscaled pixel statistics and Auto recommendation |
| `image-frame.js` | `ImageFrame` (`kind: 'canvas' \| 'buffer'`, RGBA8) |
| `enhance.js` | Canvas CSS filters + Laplacian-style sharpen; UI name map |
| `export.js` | `canvas.toBlob` export; JPEG white-fill for missing alpha |
| `result.js` | `ProcessingResult` `{ ok, image, steps, errors, meta }` |
| `opencv/opencv-loader.js` | One-shot local OpenCV.js init |
| `adapters/opencv-adapter.js` | Frame ↔ `cv.Mat`, alpha extract/restore, resource tracking |
| `adapters/onnx-runtime-adapter.js` | ORT Web load + SHA-256-pinned Real-ESRGAN session |
| `adapters/super-resolution-adapter.js` | RGBA ↔ NCHW RGB, clamp, alpha bilinear ×4 |
| `adapters/super-resolution-tiling.js` | 256 px tiles, 32 px halo |
| `adapters/nafnet-deblur-adapter.js` | NAFNet pad/crop, gates, same-size RGBA restore |

Processors **must return a new frame**. The pipeline rejects reuse of the input object.

### 2.3 Enhancement Engine, Registry, and Pipeline

**Registry** (`createRegistry`): methods expose `id`, `name`, `description`, `category`, `parameters`, `defaults`, `validateParams`, `process`, optional `isCompatible`. Duplicate IDs are rejected.

**Pipeline** (`runPipeline`): clone original (unless the first method sets `preservesInput`), then for each `{ methodId, params }`: compatibility → validate → `process`. Output of step *n* is input of step *n*+1. Failures become `ok: false` with a machine-readable `code` (`UNKNOWN_METHOD`, `INVALID_PARAMS`, `INCOMPATIBLE`, `PROCESS_FAILED`, `CANCELLED`, `SUPERSEDED`, `NAFNET_QUALITY_REJECTED`, …).

Synchronous `process()` keeps a synchronous `ProcessingResult`. If `process()` returns a Promise (AI methods), the pipeline returns `Promise<ProcessingResult>` and continues remaining steps after settlement.

**Engine facade** (`createEnhancementEngine`):

- Registers builtins, CLAHE, denoising, Unsharp Mask, AI Upscale, NAFNet (unless opted out).
- `planUiEnhancementSteps` maps the UI preset to one pipeline step.
- `runUiEnhancement` — sync UI path (Canvas methods).
- `runUiEnhancementAsync` — always a Promise; **each call aborts the previous** (`SUPERSEDED` if the old job still finishes). Used for AI Upscale and AI Deblurring.
- Isolated providers: Super-Resolution worker vs NAFNet worker are never shared.

**UI planning fact:** selecting Auto, Brightness, Contrast, Saturation, Sharp, or Balanced in the UI does **not** call the atomic registry methods. The planner builds a single `basic-adjust` step with resolved slider values. Atomic methods (`brightness`, `contrast`, `saturation`, `sharp`, `balanced`) exist for direct `runMethod` / tests. CLAHE, denoising, Unsharp Mask, AI Upscale, and AI Deblurring each map to their own method id.

**Auto** is a **planner**, not an algorithm. `auto.process()` throws if invoked in a pipeline. The UI resolves Auto via `analysis.recommendMethod`, then runs `basic-adjust`.

### 2.4 OpenCV.js

- Artifact: TechStark `opencv-js-5.0.0-build8`, OpenCV **5.0.0**, split `opencv.js` + `opencv_js.wasm`, non-threaded WASM (`vendor/opencv/`).
- Loaded once by `ensureOpenCv()` from `/vendor/opencv/opencv.js`.
- Used by CLAHE, Median, Gaussian, Bilateral, Unsharp Mask on the **main thread**.
- Alpha is extracted, RGB/gray is filtered, alpha is merged back.

### 2.5 ONNX Runtime Web

- Vendored **onnxruntime-web 1.31.1** (`vendor/onnxruntime/ort.wasm.min.mjs`).
- Default execution provider: **`wasm`**, `numThreads: 1`, `proxy: false`.
- Two separate sessions: Real-ESRGAN (`realesr-general-x4v3.onnx`) and NAFNet (`nafnet-gopro-w32.onnx`).
- Model bytes are checked for size and **SHA-256** before session create.
- CDN model URLs are refused by the worker protocol.

### 2.6 Web Workers

| Worker | Script | Role |
| --- | --- | --- |
| Super-resolution | `core/workers/super-resolution.worker.js` | Real-ESRGAN tiling + inference |
| NAFNet deblur | `core/workers/nafnet-deblur.worker.js` | Full-frame NAFNet + quality gates |

Both **must** run in a Worker. There is no main-thread inference fallback (`WORKER_UNAVAILABLE` if `Worker` is missing). One client and one ONNX session per provider; `releaseSuperResolution` / `releaseNafnetDeblur` terminate and recreate on demand.

CSS-filter and OpenCV methods still run on the main thread. Buffer sharpen (`sharp`) is marked `workerCapable: true` but has **no** Worker implementation yet (`getWorkerCompatibilityReport()`).

### 2.7 Progress, cancellation, request management, errors

- **AI Upscale:** `onProgress` reports `initialize`, tiling, per-tile `tile-complete`, percent. Cancel uses `AbortSignal`; cooperative stop **between tiles**; if a tile is stuck past a grace period, the worker is terminated.
- **AI Deblurring:** progress stages (`initialize`, preprocess, inference, complete). Cancel is **hard terminate** (WASM inference is not preemptible). A prior successful canvas is kept.
- **Supersede:** a new `runUiEnhancementAsync` aborts the in-flight request so a stale result cannot replace a newer one.
- **Generation counters** in `app.js` (`processGeneration`, `qualityMetricsJob`) drop results after Clear / new file / new Apply.
- **NAFNet quality reject** (`NAFNET_QUALITY_REJECTED`): rejected tensors are never published. Compare/Export keep the last successful image. The UI states that automatic retry and gate weakening are disabled.
- **OpenCV / Canvas errors** surface as toasts and `ProcessingResult.errors` without replacing a prior successful result when the apply path uses `finishFailure`.

---

## 3. Implemented Image Enhancement Methods

Only methods registered in the production engine **and** exposed in `frontend/index.html` are listed. Restormer, FSNet, NAFNet-width64 UniMotion, ConVIR, and Wiener remain research assets (`docs/research/`, extra `vendor/models/`) and are **not** production methods.

### 3.1 Basic image enhancement

#### Auto Enhancement (`auto`)

- **Purpose:** choose a conventional correction from simple statistics.
- **Principle:** `recommendMethod` on mean luma, luma SD, and mean saturation (downscaled sample, max width 500 px). Thresholds: mean &lt; 90 → brightness up; mean &gt; 210 → brightness down; SD &lt; 45 → contrast; satMean &lt; 0.18 → saturation; else Balanced.
- **Library:** none (custom JS).
- **Limits:** not CV/AI; recommendation can disagree with perceptual quality; does not select CLAHE, denoise, Unsharp, or neural methods.

#### Brightness Correction (`brightness` UI → `basic-adjust`)

- **Purpose:** lift dark frames or pull down overexposed ones.
- **Principle:** Canvas `filter: brightness(...)`. Amount `br` maps to `100 + br/1.5` percent. If the slider is 0, Auto-like defaults: +25 if analyzed brightness &lt; 35, else −18.
- **Range:** −60 … +60.
- **Limits:** global gain; can clip; no highlight reconstruction.

#### Contrast Enhancement (`contrast` UI → `basic-adjust`)

- **Purpose:** stretch tonal range.
- **Principle:** Canvas `contrast(100 + amount %)`. Default amount 25 if the slider is 0.
- **Range:** −50 … +80.
- **Limits:** global; can crush midtones or clip extrema.

#### Saturation Adjustment (`saturation` UI → `basic-adjust`)

- **Purpose:** change colourfulness.
- **Principle:** Canvas `saturate(100 + amount %)`. Default 25 if slider is 0.
- **Range:** −80 … +100.
- **Limits:** HSV-style saturate; does not separate luma from chroma as LAB CLAHE does.

#### Sharpening (`sharp` UI → `basic-adjust` with Laplacian amount)

- **Purpose:** emphasise local detail (not deconvolution).
- **Principle:** after optional CSS filters, a 4-neighbour Laplacian boost on RGB: \(c' = c + a(4c - N)\), \(a = (\mathrm{sharpness}/100)\times 0.65\). Borders and alpha copied from the source.
- **Default:** sharpness 45 if slider is 0. Slider 0…100.
- **Limits:** does not restore lost frequencies; grain and halos rise with amount; large images with sharpening can stall the main thread (UI warns above ~12 MP).

Atomic `sharp` in the registry uses the same buffer kernel and requires ≥ 3×3.

#### Balanced Mode (`balanced` UI → `basic-adjust`)

- **Purpose:** mild multi-parameter correction.
- **Defaults if sliders are 0:** brightness 8, contrast 12, saturation 8, sharpness 0.
- **Principle:** same `enhanceImage` path as other basic presets.
- **Limits:** generic; not scene-adaptive beyond those constants.

#### CLAHE (`clahe`)

- **Purpose:** local contrast with contrast limiting (uneven lighting, low local contrast).
- **Principle:** OpenCV `CLAHE` on **luminance**. Colour: RGB → Lab, equalize L, Lab → RGB. Gray: single channel. Alpha restored.
- **Library:** OpenCV.js 5.0.0 (`cv.CLAHE` / `cv.createCLAHE`).
- **Parameters:** `clipLimit` 1…40 (default 2); `tileGridSize` integer 2…16 (default 8).
- **Limits:** ≥ 2×2; can amplify noise at high clip; OpenCV must be ready; main thread.

### 3.2 Image denoising (OpenCV.js)

All three restore source alpha. If the frame is grayscale and `preferGray` is set, filtering runs on one channel.

#### Median Filter (`median-blur`)

- **Purpose:** impulse / salt-and-pepper noise.
- **Principle:** `cv.medianBlur`.
- **Parameter:** odd `kernelSize` ∈ {3, 5, 7}, default 3.
- **Limits:** larger kernels remove more impulses and more texture; not a Gaussian-noise model.

#### Gaussian Blur (`gaussian-blur`)

- **Purpose:** smooth grainy noise.
- **Principle:** `cv.GaussianBlur`, `BORDER_DEFAULT`, `sigmaY = 0`.
- **Parameters:** `kernelSize` ∈ {3, 5, 7} (default 3); `sigma` 0…5 (default 0.8; 0 lets OpenCV derive sigma from kernel).
- **Limits:** blurs edges and fine detail; this is smoothing, not edge-aware denoising.

#### Bilateral Filter (`bilateral-filter`)

- **Purpose:** reduce noise while keeping edges better than Gaussian blur.
- **Principle:** `cv.bilateralFilter` (destination ≠ source).
- **Parameters:** `diameter` 1…15 (default 5); `sigmaColor` 1…150 (default 50); `sigmaSpace` 1…150 (default 50).
- **Limits:** slower than Gaussian; strong sigmas still wash texture; main thread.

`probeNlMeansSupport` exists; **Non-Local Means is not a registered method**.

### 3.3 Image sharpening — Unsharp Mask (`unsharp-mask`)

- **Purpose:** apparent sharpness via a Gaussian detail mask. **Not** motion-blur deconvolution.
- **Principle:** on Lab L (float): \(\mathrm{detail} = L - G_\sigma(L)\); suppress \(|\mathrm{detail}| &lt; \mathrm{threshold}\); \(L' = L + \mathrm{amount}\cdot\mathrm{detail}\); saturate to 8-bit. A/B unchanged. Alpha restored.
- **Library:** OpenCV.js (`GaussianBlur`, add/subtract).
- **Parameters:** `radius` ∈ {3, 5, 7, 9} (default 5); `amount` 0.1…3 (default 1); `threshold` 0…32 (default 2, 8-bit units).
- **Limits:** halos at high amount; noise if threshold is low; does not invert a blur PSF.

Frequency-domain Wiener is only probed (`probeWienerSupport`); **not implemented**.

### 3.4 AI Super-Resolution — Real-ESRGAN / AI Upscale ×4

See §5.1.

### 3.5 AI restoration — NAFNet-GoPro-width32 / AI Deblurring

See §5.2.

---

## 4. Image Processing Workflow

### 4.1 Lifecycle

1. **Upload / validation.** `validateImageFile`: MIME `image/png`, `image/jpeg`, `image/webp`, or extension fallback `.png/.jpg/.jpeg/.webp` when type is empty/`octet-stream`. Other image types are rejected in Ukrainian.
2. **Decode.** `URL.createObjectURL` → `HTMLImageElement`. Previous object URLs are revoked. Metrics UI and analysis panel reset.
3. **Initial analysis.** `analyzeImage` draws a copy scaled to max width 500 px, computes brightness/contrast/saturation percentages, recommends a basic method. Independent of Stage 8 quality metrics.
4. **Method selection.** User picks a card and optional sliders, or Apply Auto.
5. **Dispatch.**
   - OpenCV ids: `ensureOpenCv()` then `runUiEnhancement`.
   - `ai-upscale-x4` / `ai-deblur-nafnet-gopro-w32`: size gate (no resize/crop of the source), then `runUiEnhancementAsync` with `AbortSignal` and progress.
   - Other UI presets: `runUiEnhancement` → `basic-adjust` on a cloned canvas frame.
6. **Processing.** Pipeline produces a new `ImageFrame`. UI stores `result.canvas` as `state.processed`. Source `HTMLImageElement` is unchanged.
7. **Compare.** Split overlay + side-by-side. After **successful** apply only: idle-scheduled `compareImageQualityMetrics` + `analyzeEnhancementComparison`.
8. **Export.** `exportProcessedImage` on the processed canvas.

Cancel, quality reject, worker error, or supersede **do not** write a new processed canvas or a new metrics/analysis snapshot.

### 4.2 Formats

| Direction | Formats |
| --- | --- |
| Input | PNG, JPEG, WEBP (as decoded by the browser) |
| Working buffer | RGBA8 `ImageFrame` / Canvas |
| Output | PNG (lossless, alpha kept), JPEG (quality slider 50–100, default 92; **white background**, no alpha), WEBP (same quality slider) |

### 4.3 Alpha

- CSS/`enhanceImage` sharpen copies alpha unchanged; borders preserved.
- OpenCV methods extract and restore alpha.
- Real-ESRGAN: RGB inferred; **alpha bilinear ×4** (half-pixel centers, INTER_LINEAR semantics). Fully opaque sources stay opaque.
- NAFNet: **source alpha copied exactly**; RGB only is inferred.

### 4.4 Size and processing limits

| Path | Constraint |
| --- | --- |
| Basic / OpenCV | No hard pixel cap in the engine. Practical limit is main-thread time/memory. Sharpening toast if &gt; 12 MP and sharpness &gt; 0. |
| AI Upscale ×4 | Max side **2048 px**, max **1 048 576** input pixels (1 MP). Soft UI warning from **0.25 MP**. Output is exactly 4× width and height. |
| AI Deblurring | Max side **1024 px**, max **1 MP**. UI time-warning bands: ≤384; 384–512; 512–768; 768–1024. **No** automatic downscale. |
| NAFNet geometry | H, W padded to multiples of **16**, then cropped back. |
| SR tiling | Core tile **256 px**, halo **32 px** per side (production worker). |

### 4.5 Original vs copy

The original file/image is not overwritten. The pipeline clones the working frame unless the method sets `preservesInput` (AI Upscale and NAFNet). Those methods still copy RGBA into the Worker (`transferInput: false`); the caller’s frame is not transferred or mutated. Tests assert source immutability for SR and NAFNet.

---

## 5. AI-Based Enhancement Modules

### 5.1 Real-ESRGAN general-x4v3 — AI Upscale ×4

| Item | Implementation |
| --- | --- |
| Method id | `ai-upscale-x4` |
| Weights | `vendor/models/realesr-general-x4v3/realesr-general-x4v3.onnx` (SHA-256 pinned in `onnx-runtime-adapter.js`) |
| Architecture | SRVGGNetCompact, official Real-ESRGAN `realesr-general-x4v3`, ONNX opset 17, fp32 |
| I/O | NCHW RGB float32, value = u8/255, **no** mean/std; output spatial size ×4; clamp to [0,1] then `round(v×255)` |
| Runtime | ORT Web 1.31.1, WASM, 1 thread, **Worker only** |
| Tiling | 256 px cores, 32 px overlap; required so large frames fit WASM memory |
| Flags | `async`, `sourceOnly` (must be pipeline step 0), `preservesInput` |
| Parameters | none; `scale` must be 4 if provided |
| Auto/Balanced | **never** include this method |

**Limitations:** reconstructs *plausible* high-frequency content, not ground-truth detail; Tenengrad/Immerkaer after ×4 are **not** like-for-like vs the original grid; WASM is slow on large tiles (engine notes ~45–60 s at 512² as an orientation, not a guaranteed SLA); cancel between tiles, not mid-kernel; grayscale sources are forced to R=G=B after inference (BT.601), matching upstream RealESRGANer.

**Verification:** `npm run test:sr` (adapter, tiling, worker, engine) and `test:sr:browser`. Browser smoke applies real ×4 on a 64×64 fixture (256×256 out).

### 5.2 NAFNet-GoPro-width32 — AI Deblurring

| Item | Implementation |
| --- | --- |
| Method id | `ai-deblur-nafnet-gopro-w32` |
| Weights | `vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx` (~68.9 MB, SHA-256 pinned) |
| Origin | Official Megvii NAFNet GoPro width-32 checkpoint, self-exported ONNX opset 17 |
| I/O | NCHW RGB [0,1], **same spatial size** after pad/crop; H,W multiples of 16 |
| Runtime | Same ORT Web WASM stack, **separate** Worker/session from Upscale |
| Tiling | **None** in production (full-frame only) |
| Flags | `async`, `sourceOnly`, `preservesInput`; empty params object |
| Auto/Balanced | **never** include NAFNet |

**Quality gates** (`core/quality/nafnet-quality-gates.js`) run on **unclamped** float RGB **before** uint8 conversion:

- Gate A: reject NaN / Inf / bad shapes.
- Gate B: reject if clip percentage &gt; 25% or maxAbs &gt; 2.5 (calibrated from `docs/research/nafnet-quality/results.json`; known-good clip was ≤ ~14.7%, known-bad ≥ ~71%). Soft warning below reject.
- Gate C: residual/distribution **diagnostic only** (no reject cutoff).

Passing gates means **numerical safety**, not visual success. The model is trained on **GoPro-style motion blur**. Defocus, Gaussian blur, or already-sharp photos can fail gates or look worse. The UI says so on reject (`NAFNET_QUALITY_REJECTED`) and does not auto-retry.

**Limitations:** 1024² hard cap; long WASM runs (engine notes ~20 s @512², ~45 s @768², ~100 s+ @1024² on a development APU — orientation only); cancel = worker terminate; no resize fallback.

**Verification:** `test:nafnet`, `test:nafnet:safe` (adapter + worker, including known-good/known-bad fixtures), `test:nafnet:engine`, `test:nafnet:ui`. Browser smoke uses a **stub Worker** for deblur UI/cancel/reject, not full-model inference.

---

## 6. Image Quality Evaluation and Comparison

This layer does **not** need a reference photograph. It does **not** compute PSNR, SSIM, or MOS. It does **not** emit a single quality score.

Three independent measurement systems exist and must not be mixed:

| System | Module | Used for |
| --- | --- | --- |
| Auto planner | `analysis.js` | 0–100 brightness/contrast/saturation heuristics |
| NAFNet gates | `nafnet-quality-gates.js` | Raw tensor safety |
| Reference-free diagnostics | `quality-metrics.js` + `enhancement-analysis.js` | Compare table and Ukrainian summary |

### 6.1 Metrics (Stage 8.1)

All photometric metrics use stored sRGB 8-bit RGBA **without** linearization. Luma is BT.601: \(Y = 0.299R + 0.587G + 0.114B\) (same weights as Auto analysis). \(\alpha = 0\) is ignored. Tenengrad and Immerkaer need a fully opaque 3×3 neighbourhood.

**Sharpness — Tenengrad.** Mean of \(G_x^2 + G_y^2\) with 3×3 Sobel on luma. Unbounded; 0 on flats. Higher means stronger gradients (edges, texture, **or** noise/oversharpening). Unavailable if W or H &lt; 3. Limitation: 1-pixel checkerboards sit in the Sobel Nyquist null space (\(T \approx 0\)).

**Noise — Immerkaer (1996).** Laplacian \(\hat\sigma = \sqrt{\pi/2}\cdot\frac{1}{6N}\sum |Y * N|\) in 8-bit luma units. Near 0 on constants and linear ramps. Texture, text, and sharp edges **inflate** \(\hat\sigma\). Luma-only; not a salt-and-pepper detector.

**Contrast — RMS (Peli).** \(\mathrm{std}(Y)/255\) on luma in [0,1]. Percentile contrast \((Y_{p95}-Y_{p5})/255\) is also computed; the Compare table shows RMS. This is **not** Auto’s `(sd/128)×100`.

**Dynamic range.** Primary compare field: \(Y_{p95}-Y_{p5}\) in 8-bit units. Min/max/mean/p1/p99 are stored; min/max are outlier-sensitive.

**Clipping.** Opaque pixels with \(Y \le 5\) (near-black) and \(Y \ge 250\) (near-white), as percent and counts. Same thresholds on original and processed.

**Resolution.** Width, height, pixel count, megapixels; compare adds `scaleX/Y`, `pixelCountRatio`, `looksLikeUpscaleX4` (both scales exactly 4).

Implementation: two deterministic passes (histogram/moments/clipping, then interior 3×3). No extra full-size luma buffer. Read-only pixels.

### 6.2 Original vs enhanced comparison

`compareImageQualityMetrics(original, processed)` runs the same functions independently. Per field:

- `absoluteDifference` = processed − original  
- `relativeChange` = difference / original, or **`null`** if original is 0 and processed is not (undefined division). Both zero → 0  
- `direction`: increased | decreased | unchanged | undefined  
- `comparable`: **yes** | **caution** | **no**  
- English `interpretation` strings that never say “quality improved”

When resolution changes:

| Field | Comparable |
| --- | --- |
| Dimensions, pixel count | yes |
| Clipping % | yes |
| RMS contrast, p5–p95 | caution |
| Tenengrad, Immerkaer | **no** |

### 6.3 Automatic textual analysis (Stage 8.3)

Pure module `analyzeEnhancementComparison(comparison, { methodId })`. No second metric pass, no model, no quality score.

Ukrainian observations are emitted only if deltas exceed **reporting** (jitter) gates, not perceptual grades:

| Field | Report if |
| --- | --- |
| Sharpness | \|Δ\| ≥ 40 or ≥ 12% |
| Noise | \|Δ\| ≥ 0.35 or ≥ 15% |
| RMS contrast | \|Δ\| ≥ 0.012 or ≥ 10% |
| Dynamic range | \|Δ\| ≥ 8 or ≥ 8% |
| Clipping | \|Δ\| ≥ 1 percentage point (increase → warning of possible tonal loss) |

Safety wording: sharpness up ≠ better detail; noise down ≠ better quality; clipping up = possible lost extrema. ×4: explain ×4 / ×16 pixels; do not treat sharpness/noise as normal before/after; clipping may still be compared. Deblur: numbers do not prove motion-blur restoration. Missing/incomparable metrics are stated. Summary always includes that this is **not** a universal quality score.

UI block **Автоматичний аналіз результату** sits in the Quality Metrics card. It is filled only from a successful compare after a successful enhancement.

### 6.4 Why this is not a universal score

Sharpening, denoising, contrast stretch, and ×4 move these indicators in **conflicting** directions. Averaging them would hide trade-offs. Grid-dependent operators are invalid across resolution change. Immerkaer confuses texture with noise. Tenengrad rises for both real edges and grain. Clipping can be intended (graphics) or harmful (photo highlights). No MOS calibration is implemented.

### 6.5 Measurement error sources

- sRGB as stored (not linear light)  
- Transparent and tiny frames (no 3×3)  
- Sobel Nyquist on 1-px patterns  
- Texture-driven Immerkaer  
- Auto analysis uses a **downscaled** copy; quality metrics use the **full** frame — the two contrast numbers are not interchangeable  
- JPEG export discards alpha and can add compression before any later re-import  

---

## 7. User Interface and Export Functionality

- **Upload:** picker + drag-and-drop; Clear; Analyze. Analysis card shows recommended method and three percentages.
- **Methods:** one selected card; shared basic sliders or dedicated panels (CLAHE, Median, Gaussian, Bilateral, Unsharp, AI size/progress). Apply runs the mapped engine path.
- **Progress / cancel:** AI Upscale and AI Deblurring show percent text, a bar, and a cancel button. Size warnings do not resize the file.
- **Compare:** default split view with a range slider; “Поруч” side-by-side. Labels Оригінал / Покращене.
- **Quality Metrics:** table Показник / Оригінал / Покращене / Зміна; ×4 banner that sharpness/noise are incomparable; clipping remains comparable.
- **Automatic analysis:** short bullets, clipping warnings, overall paragraph (Ukrainian).
- **Export:** filename, PNG/JPEG/WEBP, JPEG/WEBP quality 50–100. Preview is the processed canvas. Files are built with `toBlob` in the browser.

---

## 8. Technology Stack

Confirmed in the repository (no npm runtime dependencies in `package.json`):

| Area | Technology |
| --- | --- |
| Languages | JavaScript (ES modules in tests/scripts; IIFE + global `LumaTrace` in the app). Python appears only in **research** verification scripts (`test:restormer:*`), not in the production app. |
| Frontend | HTML5, CSS3, Canvas 2D, vanilla JS |
| Serving | Node.js `scripts/dev-server.mjs` (built-in `http`/`fs`), port **4173** |
| Classical CV | OpenCV.js **5.0.0** (WASM) |
| Inference | ONNX Runtime Web **1.31.1**, execution provider **wasm** |
| Model format | ONNX opset 17, float32 NCHW |
| Production models | `realesr-general-x4v3.onnx`, `nafnet-gopro-w32.onnx` |
| Workers | Dedicated module Workers for SR and NAFNet |
| Tests | Node `assert` runner (`npm test`); Playwright Chromium **1.49.1** installed on demand (`test:browser`); dedicated OpenCV / SR / NAFNet scripts |

Not used in production: React/Vue, WebGPU EP, remote APIs, PSNR/SSIM libraries, a package bundler.

---

## 9. Technical Limitations and Current Implementation Status

### 9.1 Honest limits of the product

- Client-side only; large WASM models (~5 MB SR, ~69 MB NAFNet) load in the browser.
- Main-thread OpenCV and CSS filters can freeze the UI on large photos.
- Basic Auto cannot choose CLAHE, denoise, Unsharp, or AI methods.
- Laplacian / Unsharp increase *apparent* sharpness; they do not invert blur.
- Real-ESRGAN ×4 is capped at 1 MP input and is not perceptually scored in-app.
- NAFNet is motion-deblur (GoPro) with safety gates, not a general restorer; 1024² cap; no tiling in production.
- Quality metrics are diagnostics, not a grade.
- JPEG export flattens transparency on white.
- No reference-based PSNR/SSIM in the application (README “future” item; still true).

### 9.2 Documentation vs code

| Older docs | Actual code |
| --- | --- |
| README: no AI, no Workers | AI Upscale + NAFNet Workers are production |
| architecture.md: CLAHE not in UI | CLAHE is a Methods card |
| architecture.md: Workers not introduced | `getWorkerCompatibilityReport().workerIntroduced === true` |

### 9.3 Production vs research

**In the app:** methods listed in §3 and §5; metrics in §6.

**Not in the app (research trees only):** Restormer DPDD, FSNet, extra deblur comparison weights, NAFNet tiled-inference experiments, `probeNlMeansSupport` / `probeWienerSupport` without implementations.

### 9.4 Verification status (do not treat as new benchmarks)

| Surface | How it is tested |
| --- | --- |
| Registry, pipeline, basic methods, metrics, analysis | `npm test` (Node) |
| Full UI path including Compare/Export, ×4 on a small real model, deblur **stub** | `npm run test:browser` (Playwright) |
| OpenCV CLAHE / denoise / unsharp | `npm run test:opencv` |
| Real-ESRGAN WASM, tiling, worker, engine | `npm run test:sr` (+ optional `test:sr:browser`) |
| NAFNet hashes, WASM, gates, worker, engine | `npm run test:nafnet*` |
| NAFNet production UI | `test:nafnet:ui` |

This audit did not re-run those suites and does not invent timings. Approximate WASM durations quoted in `engine.js` `blockingRisks` are **in-source orientation notes** from development, not results of this document.

### 9.5 Implementation status summary

LumaTrace is a working educational prototype: local browser lab with conventional tools, two pinned neural models behind Workers, and a reference-free compare/analysis layer. It is suitable as the factual basis for academic sections on design, implementation, and operation, provided research-only models are not described as shipped features and quality numbers are not presented as a universal quality index.
