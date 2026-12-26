# LumaTrace — Reference-Free Image Quality Metrics (Stage 8.1)

These diagnostics describe an image, or an original vs processed pair, **without a reference photograph**. They are **not** a universal quality score. LumaTrace does **not** combine them into one number, does **not** claim perceptual MOS, and does **not** require PSNR/SSIM.

Module:

- `core/quality/metric-utils.js` — luma, transparency, percentiles, 3×3 operators
- `core/quality/quality-metrics.js` — `computeImageQualityMetrics(frame)`, `compareImageQualityMetrics(original, processed)`

They accept the existing RGBA8 `ImageFrame` (`kind: 'buffer' | 'canvas'`). Pixel buffers are **read-only**. There is no OpenCV or ONNX dependency.

This module is independent of:

- `core/analysis.js` (Auto-planner brightness/contrast/saturation percentages)
- `core/quality/nafnet-quality-gates.js` (NAFNet raw-tensor safety gates)

Auto still uses `analysis.computeMetrics`. NAFNet gates still use unclamped float tensors. Do not mix the three.

---

## Why there is no universal score

No single number can say whether an enhancement is “better”:

- Sharpening raises gradient energy **and** can raise the noise estimator.
- Denoising lowers estimated residual **and** can lower sharpness.
- Stretching contrast raises RMS **and** can clip shadows/highlights.
- AI Upscale ×4 changes the pixel grid, so Tenengrad and Immerkaer are not like-for-like.

A weighted “AI quality score” would hide those trade-offs. Stage 8.1 reports **separate, documented indicators** plus a short interpretation of *direction*, never a pass/fail grade.

---

## Pixel coverage

| Rule | Behavior |
|------|----------|
| Color space | sRGB 8-bit RGBA as stored in the frame (no linearization) |
| Luma | ITU-R BT.601, same weights as `analysis.js`: \(Y = 0.299 R + 0.587 G + 0.114 B\) |
| Grayscale | Opaque pixels have \(R = G = B\) |
| Transparent | \(\alpha = 0\) is ignored for every photometric metric |
| Partial alpha | Included (the stored RGB is used as-is) |
| Interior operators | Tenengrad and Immerkaer require a **3×3 fully opaque** neighborhood |

If every pixel is transparent, `ok` is still true, `code` is `NO_OPAQUE_PIXELS`, and photometric values are `null` / `available: false`. Dimensions remain valid.

---

## Metrics and formulas

### A. Sharpness — Tenengrad

**Method:** Tenenbaum (1970) / Krotkov (1988) Tenengrad on luma.

3×3 Sobel:

\[
G_x = \begin{bmatrix}-1&0&1\\-2&0&2\\-1&0&1\end{bmatrix} * Y,\quad
G_y = \begin{bmatrix}-1&-2&-1\\0&0&0\\1&2&1\end{bmatrix} * Y
\]

\[
T = \frac{1}{N}\sum_{(x,y)\in\Omega} \bigl(G_x^2 + G_y^2\bigr)
\]

where \(\Omega\) is the set of interior pixels whose 3×3 neighborhood is fully opaque.

| | |
|--|--|
| Unit | Mean squared Sobel magnitude on 8-bit luma |
| Range | \(0\) on flats; unbounded above (thousands on strong edges) |
| Normalization | Mean over \(N\) valid pixels (size-normalized, not a 0–100 score) |
| Unavailable | Width or height \(< 3\), or no opaque 3×3 neighborhood |

**Interpretation:** higher \(T\) means stronger local luminance gradients (edges, texture, or noise). It is **not** “more sharpness = better”. Oversharpening and grain both raise \(T\).

**Limitation:** a 1-pixel black/white checkerboard is at Nyquist and lies in the 3×3 Sobel null space, so \(T \approx 0\) even though the image is not smooth. Use block checks (≥2 px) or natural edges. Immerkaer still responds to that pattern.

**Tested:** uniform gray → \(0\); 2×2-cell checkerboard \(\gg 0\); box-blurred edge \(< \) sharp edge.

---

### B. Noise level — Immerkaer (1996)

**Method:** J. Immerkaer, “Fast Noise Variance Estimation”, *Computer Vision and Image Understanding*, 1996.

Laplacian kernel (zero on linear ramps, responds to second differences):

\[
N = \begin{bmatrix}1&-2&1\\-2&4&-2\\1&-2&1\end{bmatrix}
\]

\[
\hat\sigma = \sqrt{\frac{\pi}{2}}\cdot\frac{1}{6\,N_{\mathrm{valid}}}\sum_{(x,y)\in\Omega} \lvert Y * N \rvert
\]

The factor \(6 = \sqrt{\sum N_{ij}^2}\) and \(\sqrt{\pi/2}\) convert mean absolute response to a Gaussian \(\sigma\) in **8-bit luma units**. \(N_{\mathrm{valid}}\) is the opaque-neighborhood count (not always \((W-2)(H-2)\)), so transparency does not silently dilute the estimate.

| | |
|--|--|
| Unit | Estimated Gaussian \(\sigma\) on 8-bit luma |
| Range | \(0\) on constants and linear ramps; larger on grain, edges, and texture |
| Unavailable | Same 3×3 neighborhood rule as Tenengrad |

**What it is not:** a detector that “every high-frequency detail is noise”. First-order structure (smooth ramps) cancels. **Texture, text, and sharp edges inflate \(\hat\sigma\)**. That is a documented limitation, confirmed on a checkerboard (high estimate) versus a linear ramp (near zero) plus a ramp-with-noise (estimate rises).

Chroma-only noise is not estimated (luma-only). Salt-and-pepper is not the estimator’s model (it targets additive Gaussian noise).

---

### C. Contrast

**RMS contrast** (Peli, 1990), luma mapped to \([0,1]\):

\[
C_{\mathrm{rms}} = \frac{1}{255}\sqrt{\frac{1}{N}\sum_i (Y_i - \mu)^2} = \frac{\mathrm{std}(Y)}{255}
\]

**Percentile contrast** (robust):

\[
C_{p} = \frac{Y_{p95} - Y_{p5}}{255}
\]

| | RMS | Percentile |
|--|-----|------------|
| Unit | dimensionless, luma in \([0,1]\) | dimensionless |
| Range | \(0\) (flat) … \(\approx 0.5\) (full black/white split) | \(0\) … \(1\) |
| Isolated pixels | Affects RMS | Mostly ignored (p5/p95) |

Higher contrast is **not** automatically better.

This is **not** `analysis.computeMetrics().contrast`, which is a 0–100 Auto-planner heuristic \((\mathrm{sd}/128)\times 100\).

---

### D. Dynamic range

Primary indicator: **robust luma span** \(Y_{p95} - Y_{p5}\) in 8-bit units (0–255).

Also reported: `min`, `max`, `mean`, `p1`, `p99`. Min/max are outlier-sensitive; the percentile span is the comparison field.

A larger span is **not** automatically a better image (a crushed, clipped graphic can still span 0–255).

Percentile rank: \(\mathrm{floor}(p/100 \cdot (N-1))\) on a 256-bin histogram of rounded luma.

---

### E. Clipping

On opaque pixels, with **the same thresholds** for original and processed:

| Class | Rule |
|-------|------|
| Near-black | \(Y \le 5\) |
| Near-white | \(Y \ge 250\) |

Reported as **percent of opaque pixels** and raw counts.

Increased clipping **may** mean lost shadow/highlight detail. It is not a defect score by itself (a logo on white is supposed to clip).

---

### F. Dimensions

| Field | Meaning |
|-------|---------|
| `width`, `height` | Frame size in pixels |
| `pixelCount` | \(W \times H\) (includes transparent pixels) |
| `megapixels` | `pixelCount / 1e6` |
| Compare: `changed`, `scaleX`, `scaleY`, `pixelCountRatio` | Size relationship |
| `looksLikeUpscaleX4` | Both scales are exactly 4 |

---

## Before / after comparison

`compareImageQualityMetrics(original, processed)` runs the same functions independently and returns, per field:

- `original` / `processed` values
- `absoluteDifference` = processed − original
- `relativeChange` = difference / original, or **`null`** when original is 0 and processed is not (division undefined). Both-zero → `0`
- `direction`: `increased` | `decreased` | `unchanged` | `undefined`
- `comparable`: `yes` | `caution` | `no`
- `interpretation`: a short caution, **never** “quality improved”

Direction policy:

| Field | Increase is… |
|-------|----------------|
| Noise \(\hat\sigma\) | Generally unfavorable, unless texture/sharpening is the cause |
| Sharpness \(T\) | **Not** automatically favorable |
| Contrast / range | **Not** automatically favorable |
| Clipping % | Often a warning (lost extrema) |

---

## Resolution changes (AI Upscale ×4)

When \(W\) or \(H\) changes:

| Field | Comparable? |
|-------|-------------|
| Dimensions / pixel count | Yes — this is the point of ×4 |
| Clipping percentages | Yes (same thresholds, same luma definition) |
| RMS contrast, p95−p5 | **Caution** — related but not identical across grids |
| Tenengrad, Immerkaer | **No** — they live on the pixel lattice |

If both scales are exactly 4 (`pixelCountRatio === 16`), the compare result adds an **AI Upscale ×4** note. Do not treat a Tenengrad delta after ×4 as “the upscaler added this much sharpness.”

---

## Performance

Implementation:

- One full pass for histogram, mean/variance, clipping, grayscale
- One interior 3×3 pass for Tenengrad + Immerkaer
- **No** full-resolution luma plane allocation
- No sampling by default (every opaque pixel; every valid 3×3)

Deterministic: no RNG, no data-dependent skips.

Representative wall times are recorded by `npm test` (synthetic RGB, this machine). Order of magnitude: well under a second at 512² and a few seconds at 1024² in JavaScript.

---

## Invalid input

`computeImageQualityMetrics` does **not** throw for bad callers. It returns `{ ok: false, code: 'INVALID_FRAME', metrics: null }` for null/empty frames, non-positive sizes, and buffer length mismatches.

---

## API

```js
const one = LumaTrace.computeImageQualityMetrics(frame);
const pair = LumaTrace.compareImageQualityMetrics(originalFrame, processedFrame);
```

Constants: `IMAGE_QUALITY_METRICS_VERSION`, `IMAGE_QUALITY_LUMA_WEIGHTS`, `IMAGE_QUALITY_CLIP_THRESHOLDS`.

Enhancement methods, ONNX weights, and Auto/Balanced planning are unchanged by this module.

---

## Stage 8.2 — Compare UI

The Compare page section **Показники якості** calls `compareImageQualityMetrics` on the original `HTMLImageElement` and the processed canvas. It does **not** reimplement Tenengrad, Immerkaer, or percentiles.

| UI field | Source |
|----------|--------|
| Різкість | `sharpness.value` (Tenengrad) |
| Рівень шуму | `noiseLevel.value` (Immerkaer σ) |
| Контраст | `contrast.rms.value` |
| Динамічний діапазон | `dynamicRange` p5–p95 + span |
| Відсікання | near-black % and near-white % |
| Роздільність | width × height and pixel count |

**Change column:** numeric delta and optional relative %, or `без змін`. Never colored as “better/worse.” If `comparable === 'no'` (typical after AI Upscale ×4 for sharpness/noise), the cell is **непорівнянно**. Clipping stays comparable. A banner explains ×4 grid mismatch.

Calculation is scheduled with `requestIdleCallback` (fallback `setTimeout(0)`) so the Compare view can paint first. Stale jobs are dropped when the image is replaced, cleared, or a newer result arrives. Quality-gate rejection and cancel keep the last successful snapshot.
