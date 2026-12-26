# LumaTrace Stage 3.1 — Image Processing Libraries and Algorithms Research

**Status:** Research and architectural preparation only.  
**Date:** 2026-12-02  
**Scope:** No new algorithms, dependencies, UI changes, or Worker implementation in this stage.

This document distinguishes:

- **Verified** — confirmed from the current LumaTrace source and/or official OpenCV.js whitelist / docs.
- **Reported** — from upstream docs, npm packages, or issue trackers (not re-measured in this project).
- **Recommendation** — proposed approach for later stages.

---

## 0. Current LumaTrace capabilities (verified from source)

Inspected: `core/image-frame.js`, `result.js`, `registry.js`, `pipeline.js`, `methods/builtin.js`, `engine.js`, `enhance.js`, `image-io.js`, `export.js`, `frontend/js/app.js`, `package.json`, tests.

| Aspect | Actual behaviour |
| --- | --- |
| Pixel format | RGBA interleaved `Uint8ClampedArray` (4 bytes/pixel) or Canvas 2D backing store |
| Bit depth | **8-bit** only |
| Color space | Browser-decoded RGB as placed into Canvas (effectively display sRGB). No linear light, no wide-gamut/HDR pipeline |
| Alpha | Preserved in buffer/canvas paths; JPEG export fills **white** under transparency |
| Input formats | PNG, JPEG, WEBP only (`image-io.js`) |
| Max size | **No app-level limit**. Bound by browser Canvas memory/`drawImage` limits (environment-dependent; often fails above ~8k–16k on a side) |
| Analysis | Downscales to max width **500** for statistics only |
| Enhancement today | CSS `filter` brightness/contrast/saturate + Laplacian-style sharpen on buffers |
| Pipeline | Registry + sequential steps; original frame cloned; methods must return a **new** frame |
| Threading | Main thread. Only `sharp` is marked `workerCapable: true`. No Worker is implemented |
| Dependencies | None (`package.json` has no runtime libs) |

**Implication:** Any new library must convert to/from 8-bit RGBA frames (or Canvas) and fit the existing method interface. The architecture does **not** currently support 16-bit, Lab-native storage, or multi-channel scientific formats—even if a library does.

---

## 1. Library comparison

### 1.1 OpenCV.js (primary candidate)

| Criterion | Assessment |
| --- | --- |
| Algorithms | Mature classical filters, hist/CLAHE, color conversion, morphology, `filter2D`, etc. |
| Quality / reliability | Industry-standard reference implementations for many classical ops |
| Browser compatibility | Modern browsers with WebAssembly (**reported**: broadly supported) |
| Large images | CPU WASM; NLM-class ops especially expensive; memory grows with `cv.Mat` copies |
| Integration | Needs adapter: `ImageFrame` ↔ `cv.Mat`, alpha handling, `mat.delete()` |
| Offline | Yes, if WASM/JS assets are **vendored locally** (not loaded from CDN) |
| License | OpenCV **≥ 4.5.0: Apache-2.0** ([opencv.org/license](https://opencv.org/license/)) |
| Network | Not required at runtime if bundled; first download of assets is large |

**Verified OpenCV.js whitelist highlights** (`platforms/js/opencv_js.config.py` on OpenCV `master`):

| Available in default whitelist | Not in default whitelist |
| --- | --- |
| `GaussianBlur`, `medianBlur`, `bilateralFilter` | `fastNlMeansDenoising` / `fastNlMeansDenoisingColored` |
| `equalizeHist`, `createCLAHE` | Built-in dehaze API |
| `Laplacian`, `filter2D`, `cvtColor` | Dedicated Wiener deconvolution API |
| `photo.inpaint`, HDR/tonemap helpers | — |

**Reported sizes:** Full builds are multi‑MB (often ~8–16 MB single-file / several MB compressed WASM depending on build). Custom whitelist builds can shrink significantly (**reported** ~1–2 MB class for trimmed imgproc sets).

**Worker notes (reported):**

- Non-threaded OpenCV.js WASM **can** run in a Worker.
- Builds with `--threads` have known Worker failures and need `SharedArrayBuffer` + COOP/COEP ([opencv#25790](https://github.com/opencv/opencv/issues/25790)).
- Community packages such as `@opencvjs/worker` (**reported**, Apache-2.0) target Worker loading; still a large asset and an extra dependency decision for a later stage.

**Verdict:** Best fit for LumaTrace’s classical enhancement roadmap, provided assets are vendored and wrapped behind the existing registry.

### 1.2 WebAssembly image stacks (ImageMagick / MagickWASM)

Examples: `@imagemagick/magick-wasm`, `magickwand.js`, Magica.

| Criterion | Assessment |
| --- | --- |
| Strength | Format conversion, resize, broad codecs, compositing |
| Weakness for LumaTrace | Weaker alignment with CV enhancement APIs (CLAHE, bilateral, NLM) vs OpenCV |
| Size | Large WASM (**reported** multi‑MB) |
| Offline | Possible if vendored |
| License | ImageMagick license / package-specific — must be reviewed per chosen package before adoption |

**Verdict:** Useful later for **codec/IO** expansion, not the first choice for enhancement algorithms.

### 1.3 Hand-written JS / small pure libraries

| Criterion | Assessment |
| --- | --- |
| Strength | Tiny footprint; easy to unit-test; no WASM boot cost |
| Weakness | Easy to get wrong (borders, color spaces, performance); reinventing CLAHE/bilateral is high risk |
| Fit | Acceptable for **gamma**, simple unsharp mask, gray-world white balance if carefully tested |

**Verdict:** Complement OpenCV for tiny ops; do not replace OpenCV for CLAHE/bilateral/median.

### 1.4 WebGL / GPU JS libraries

Possible later for real-time previews. Adds shader complexity, precision quirks, and testing cost. **Not recommended** as the Stage 3 foundation.

### 1.5 Web Workers (technology, not a library)

| Criterion | Assessment |
| --- | --- |
| Benefit | Keeps UI responsive during heavy filters |
| Cost | Message-passing, transferable buffers, OpenCV init in worker, debugging |
| Current project | Documented as deferred in Stage 2; still not implemented |

**Verdict:** Plan Worker offload **after** OpenCV adapter exists; do not block algorithm integration on it.

### 1.6 Summary recommendation (libraries)

| Priority | Choice | Role |
| --- | --- | --- |
| 1 | **OpenCV.js (trimmed WASM, Apache-2.0, vendored)** | Classical enhancement algorithms |
| 2 | **Small pure-JS helpers** (optional) | Gamma, simple color balance, UI-speed ops |
| 3 | ImageMagick WASM | Later: formats / batch convert |
| Avoid for now | Full CDN OpenCV, threaded WASM requiring COOP/COEP, GPU rewrite |

---

## 2. Algorithm comparison

Legend for “Library”: **OCV** = available in default OpenCV.js whitelist (verified); **Custom** = implement with primitives / JS; **Missing** = not in default OpenCV.js photo whitelist.

### A. Noise reduction

| Algorithm | Defect | High-level idea | Advantages | Limitations / artifacts | Library | Browser fit |
| --- | --- | --- | --- | --- | --- | --- |
| Median | Impulse / salt-pepper | Replace pixel with neighborhood median | Strong on impulse noise; preserves edges better than mean | Softens fine texture; odd kernel only | **OCV** `medianBlur` | Excellent |
| Gaussian | Broadband noise | Convolve with Gaussian kernel | Fast, stable, well understood | Blurs edges and detail | **OCV** `GaussianBlur` | Excellent |
| Bilateral | Noise with edge keep | Spatial + range weighting | Better edge preservation | Slow; can posterize / gradient reverse | **OCV** `bilateralFilter` | Good; costly on large images |
| Non-Local Means | Structured noise | Average similar patches globally | High quality denoise | Very slow; memory heavy | **Missing** in default JS whitelist (`fastNlMeans*` not listed) | Only after custom OpenCV build **or** postpone |

### B. Contrast enhancement

| Algorithm | Defect | High-level idea | Advantages | Limitations | Library | Browser fit |
| --- | --- | --- | --- | --- | --- | --- |
| Histogram Equalization | Low global contrast | Flatten intensity histogram | Strong global stretch | Over-amplifies noise; unnatural look; color shift if applied per-channel naïvely | **OCV** `equalizeHist` (single-channel) | Good on L/Y channel only |
| CLAHE | Local low contrast | Tile HE + clip limit | Local detail; controllable | Tile seams if misconfigured; noise boost if clip too high | **OCV** `createCLAHE` | **Excellent first choice** |
| Gamma correction | Midtone bias / exposure feel | Power-law on normalized channels | Cheap, intuitive | Not true “contrast”; wrong gamma looks fake | **Custom** JS or LUT via OCV | Excellent |

### C. Sharpening vs deblurring (keep distinct)

| Algorithm | Defect | High-level idea | Advantages | Limitations | Library | Browser fit |
| --- | --- | --- | --- | --- | --- | --- |
| Unsharp Mask | Soft appearance | `original + amount*(original − blur)` | Classic photo look; controllable | Halos; amplifies noise — **not restoration** | OCV blur + addWeighted / JS | Excellent |
| Laplacian sharpen | Soft edges | High-pass boost (LumaTrace already has a variant) | Simple | Halos, border issues if careless — **not restoration** | Existing LumaTrace + OCV `Laplacian` | Already partially present |
| Wiener / blind deconvolution | True blur (motion/defocus) | Invert estimated PSF in frequency domain | Can recover some lost frequencies | Needs blur model; ringing; unstable | **Missing** dedicated API in JS whitelist | Defer; research-only until PSF workflow exists |

**Important:** Sharpening increases local contrast of existing edges. Deblurring attempts to invert a blur process. LumaTrace must not label Unsharp/Laplacian as “restoration.”

### D. Color correction

| Algorithm | Defect | High-level idea | Advantages | Limitations | Library | Browser fit |
| --- | --- | --- | --- | --- | --- | --- |
| White balance | Color cast | Scale channels to neutral estimate (gray-world / white-patch) | Fixes casts quickly | Fails on dominant-color scenes | **Custom** on RGBA / OCV splits | Excellent |
| Color balance | Shadows/mids/highlights tint | Per-range channel gains | Creative control | Easy to overcook | Custom | Good |
| Saturation / luminance | Dull or harsh color | HSL/HSV or chroma scale | Familiar UX | Gamut clipping | Existing CSS path + OCV `cvtColor` | Already partly present |

### E. Image restoration (classical)

| Algorithm | Defect | High-level idea | Advantages | Limitations | Library | Browser fit |
| --- | --- | --- | --- | --- | --- | --- |
| Dehazing (e.g. dark channel) | Atmospheric haze | Estimate transmission + airlight; recover radiance | Can improve outdoor haze | Artifacts on sky/bright objects; not universal | **Custom** on OCV primitives (demos exist; **no** stock `cv.dehaze`) | Possible later; not Wave-1 |
| Inpainting | Small holes | Fill masked regions from neighbors | Useful for defects | Needs mask UI | **OCV** `inpaint` | Later (UI dependency) |

---

## 3. Recommended initial implementation set (Wave 1)

Select a **small, non-redundant** set that delivers visible quality gains and maps cleanly to OpenCV.js.

| # | Method ID (proposed) | Algorithm | Why first |
| --- | --- | --- | --- |
| 1 | `clahe` | CLAHE on luminance | Best classical local contrast tool; mature in OpenCV.js; controllable artifacts |
| 2 | `denoise-bilateral` | Bilateral filter | Edge-aware denoise distinct from blur; available in OpenCV.js |
| 3 | `denoise-median` | Median filter | Reliable impulse-noise fix; cheap; complementary to bilateral |
| 4 | `unsharp-mask` | Unsharp masking | Proper sharpening control vs current Laplacian-only preset; honest “sharpen” UX |
| 5 | `gamma` | Gamma correction | Fast tone shaping missing from current CSS-centric set |
| 6 | `white-balance` | Gray-world (or white-patch) WB | Addresses color cast; small code; high perceived value |

**Explicitly deferred from Wave 1**

| Algorithm | Reason |
| --- | --- |
| Gaussian blur as a user “enhancement” | Mostly softens; overlap with denoise; keep as internal building block for Unsharp Mask |
| Global histogram equalization | Usually worse visually than CLAHE |
| Non-Local Means | **Not** in default OpenCV.js whitelist; too heavy for first integration |
| Wiener / true deblur | Needs PSF/reference workflow; high artifact risk |
| Dehazing | Custom, scene-dependent; later classical restoration wave |
| Duplicate saturation/brightness CSS clones | Already covered by builtins |

---

## 4. Integration architecture

### 4.1 Adapter layer (recommended)

Introduce a thin **OpenCV adapter** (future stage), e.g. `core/adapters/opencv-bridge.js`:

```
ImageFrame (RGBA8)
    → cv.Mat (CV_8UC4 or split to RGB + alpha)
    → algorithm
    → ImageFrame (RGBA8, new object)
```

Responsibilities:

- Lazy-load / init OpenCV WASM once
- Convert frames without mutating inputs
- Preserve alpha (process RGB; reattach A, or process 4ch where supported)
- Guarantee `mat.delete()` / no WASM leaks
- Map OpenCV exceptions to `ProcessingResult.errors`
- Set `workerCapable: true` only when the op runs on plain buffers/Mats without DOM

**Do not** call OpenCV from `app.js`. Register methods like today’s builtins.

### 4.2 Registry

Each Wave-1 algorithm becomes a registered method:

```js
{
  id: 'clahe',
  name: '...',
  description: '...',
  category: 'tone', // or 'denoise' | 'detail' | 'color'
  parameters: { /* method-specific */ },
  defaults: { ... },
  validateParams(params) { ... },
  isCompatible(imageInfo) { ... },
  workerCapable: true/false,
  process(frame, params, context) { /* returns new frame */ }
}
```

Example parameter sketches:

| Method | Parameters (proposed defaults) |
| --- | --- |
| `clahe` | `clipLimit` (2.0), `tileGridSize` (8) |
| `denoise-bilateral` | `diameter` (9), `sigmaColor` (75), `sigmaSpace` (75) |
| `denoise-median` | `ksize` (3) |
| `unsharp-mask` | `radius` (1.5), `amount` (1.0), `threshold` (0) |
| `gamma` | `gamma` (1.0; UI range ~0.4–2.5) |
| `white-balance` | `strength` (1.0), optional `method`: `gray-world` |

### 4.3 Pipeline

No pipeline rewrite required. Callers pass:

```js
[
  { methodId: 'denoise-median', params: { ksize: 3 } },
  { methodId: 'clahe', params: { clipLimit: 2.0, tileGridSize: 8 } },
  { methodId: 'unsharp-mask', params: { amount: 0.8 } }
]
```

`ProcessingResult.meta.methodIds` already records the chain.

### 4.4 UI strategy (later implementation stage)

Preserve current Stage 1/2 UI behaviour:

1. Keep existing presets (`basic-adjust`, etc.) unchanged.
2. Add a new “Advanced methods” group driven by `registry.list()` filtered by category.
3. Render controls from each method’s `parameters` schema (dynamic sliders).
4. Optional: allow multi-step recipes later; Wave 1 can still be **one method at a time** like today.

### 4.5 Dimensions, color, transparency, unsupported formats

| Concern | Strategy |
| --- | --- |
| Large images | Warn above configurable MP threshold; optional downscale-for-preview + full-res apply |
| Color | Prefer CLAHE/WB on luminance / linear-ish RGB carefully; document sRGB 8-bit limit |
| Alpha | Preserve; never run HE on alpha as if it were luma |
| Unsupported formats | Keep reject path in `image-io`; do not silently convert via OpenCV unless a dedicated import stage is added |
| OpenCV init failure | Method `isCompatible` / engine preflight returns structured error; UI toast |

---

## 5. Performance considerations

### 5.1 Likely expensive ops (relative)

1. Bilateral (and any future NLM) — worst
2. CLAHE on full-res multi-MP images — moderate
3. Median with large `ksize` — moderate
4. Unsharp (Gaussian + blend) — moderate
5. Gamma / white-balance — cheap
6. Current CSS filters — relatively cheap but still main-thread + full canvas

### 5.2 Web Workers (plan only — not implemented here)

**Recommendation:** After OpenCV adapter works on the main thread, move OpenCV init + `process` into a dedicated Worker using a **non-threaded** WASM build.

Safe pattern (**recommendation** based on upstream issues):

- Prefer non-`--threads` OpenCV.js in Workers
- Transfer `ArrayBuffer` / `ImageBitmap` where possible
- Keep DOM/Canvas CSS methods on the main thread
- Avoid requiring COOP/COEP unless we explicitly adopt threaded WASM later

**Assumption (not verified in this repo):** `@opencvjs/worker` simplifies Worker packaging; must be evaluated for size, API stability, and offline vendoring before adoption.

### 5.3 Memory

Each `cv.Mat` and each pipeline clone can multiply memory. Adapter must delete temps. Pipeline already clones the original once; methods must not retain Mats after return.

---

## 6. Testing and evaluation strategy

### 6.1 Test image sets

| Set | Purpose |
| --- | --- |
| Synthetic salt-pepper | Median effectiveness |
| Synthetic Gaussian noise | Bilateral vs Gaussian tradeoff |
| Low-contrast gradient / tiles | CLAHE vs global HE |
| Soft Gaussian-blurred edges | Unsharp vs Laplacian (visual halos) |
| Color-cast patches | White balance |
| Gamma wedges | Tone response |
| Real photos (indoor, outdoor, faces, text) | Perceptual acceptance |
| Transparent PNG | Alpha preservation |
| Large (≥12 MP) sample | Timing / memory / UI jank |

### 6.2 Qualitative checks

- Edge preservation (no excessive blur on text/edges)
- Noise reduction without plastic skin
- Contrast improvement without crushed blacks
- Color fidelity (no unexpected casts)
- Halo inspection around high-contrast edges after sharpening

### 6.3 Quantitative metrics — use carefully

| Metric | Needs reference? | Appropriate use |
| --- | --- | --- |
| PSNR | **Yes** (clean original) | Denoise/synth experiments only |
| SSIM / MS-SSIM | **Yes** | Structural fidelity vs reference |
| Processing time | No | Performance budgets |
| Peak JS heap / Mat count | No | Leak detection |

**Do not claim higher PSNR/SSIM ⇒ better looking image.** Especially for CLAHE and creative color, perceptual preference can diverge from metrics.

Without a reference (typical user photo), rely on no-reference checks (e.g. noise estimates, contrast stats) plus human review — and label them as **heuristics**, not proof of quality.

### 6.4 Automated tests (future)

- Unit: parameter validation, alpha round-trip, deterministic synthetic outputs
- Regression: Stage 1/2 builtins remain unchanged
- Browser smoke: load OpenCV locally, run one CLAHE + export
- Optional golden images with tolerance (not pixel-perfect across browsers if CSS paths involved)

---

## 7. Licensing and offline-use considerations

| Component | License / constraint | Offline plan |
| --- | --- | --- |
| OpenCV ≥ 4.5 | Apache-2.0 (**verified** upstream license page) | Vendor `opencv.js` + `.wasm` under e.g. `vendor/opencv/`; serve via existing local server |
| LumaTrace code | Project’s own terms | Local by design |
| CDN OpenCV | Convenient but **breaks offline** and introduces supply-chain/version drift | **Avoid** for production LumaTrace |
| ImageMagick WASM (if later) | Review package license + notices before bundling | Vendor similarly |
| Threaded WASM | May force COOP/COEP headers | Avoid until necessary |

Attribution: keep Apache NOTICE/LICENSE files beside vendored binaries.

---

## 8. Proposed staged implementation roadmap

### Stage 3.2 — OpenCV foundation (no new UX yet)

1. Vendor a **trimmed** OpenCV.js WASM build (imgproc + needed core only).
2. Implement `opencv-bridge` adapter + init/preflight.
3. Register **one** method (suggest `clahe`) behind feature flag / advanced list.
4. Tests: load WASM offline, RGBA round-trip, CLAHE smoke.
5. Document download size and init time measured on target machines.

### Stage 3.3 — Wave 1 algorithms

1. Add `denoise-median`, `denoise-bilateral`, `unsharp-mask`, `gamma`, `white-balance`.
2. Extend UI with schema-driven controls (non-breaking for old presets).
3. Benchmark timings on 1 MP / 8 MP / 16 MP samples.

### Stage 3.4 — Performance

1. Main-thread → Worker for OpenCV methods (non-threaded WASM).
2. Progress events / cancellable jobs.
3. Preview downscale option.

### Stage 3.5 — Classical restoration wave (optional)

1. Custom dehaze prototype (clearly labeled experimental).
2. Evaluate custom OpenCV build **only if** NLM is required.
3. Inpainting only if mask UI is designed.

### Later — AI restoration / upscaling

Reuse the **same registry interface**; treat models as another adapter. Out of scope until classical Wave 1 is stable.

---

## 9. Risks

| Risk | Mitigation |
| --- | --- |
| WASM download size hurts UX | Trim whitelist; lazy-load on first advanced method use |
| Memory leaks via `cv.Mat` | Central adapter + tests that force GC patterns / explicit delete |
| Main-thread jank | Worker stage; MP warnings |
| Users confuse sharpen with deblur | Copy and method descriptions must stay honest |
| Default OpenCV lacks NLM | Do not promise NLM until custom build is justified |
| Browser Canvas size limits | Detect failures; show clear errors |
| Overfitting to metrics | Prefer perceptual review for CLAHE/WB |

---

## 10. Concise conclusions

1. **Verified project limits:** 8-bit RGBA Canvas pipeline, PNG/JPEG/WEBP, no Worker yet, registry/pipeline ready for new methods.
2. **Recommended library:** Vendored **OpenCV.js** (Apache-2.0, non-threaded WASM), behind an adapter — not CDN, not ImageMagick-first.
3. **Wave 1 algorithms:** CLAHE, bilateral denoise, median denoise, Unsharp Mask, gamma, white balance.
4. **Defer:** NLM (missing from default JS whitelist), Wiener deblur, dehazing, GPU rewrite.
5. **Next implementation stage:** 3.2 OpenCV foundation + single CLAHE method + offline asset packaging + regression tests.

*No production code, dependencies, UI behaviour, or algorithms were changed in Stage 3.1.*
