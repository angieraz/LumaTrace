# LumaTrace — Deblurring Research (Stage 3.4)

## 1. Unsharp Mask (implemented)

Classical sharpening: `result = original + amount × thresholded(original − GaussianBlur(original))`.

Applied on LAB **L** (or grayscale) to avoid chroma shifts. Documented in the UI as sharpening, **not** genuine deconvolution.

## 2. Wiener Deconvolution — feasibility

### Role of the PSF

The Point Spread Function (PSF) models how a sharp point spreads under blur. Observed image ≈ sharp image convolved with PSF + noise.

- **Gaussian PSF** — approximate out-of-focus / isotropic soft blur.
- **Motion PSF** — linear smear along an angle/length (camera shake or subject motion).

Wiener restoration estimates the sharp image in the frequency domain:

`Ŵ(u,v) = H*(u,v) / (|H(u,v)|² + K) · G(u,v)`

where `H` is the PSF FFT, `G` is the blurred image FFT, and `K` is a noise/regularization term.

### Requirements for a non-oversimplified implementation

1. Accurate PSF construction (Gaussian kernel pad/center; motion line kernel with length + angle).
2. Real FFT pipeline: `dft` → spectral multiply → `idft`, with correct padding to avoid circular wrap.
3. Regularization `K` (or SNR estimate); optional Tikhonov-style variants.
4. Per-channel or luminance processing with float precision and saturated conversion back to 8-bit.
5. Explicit UI for PSF type + parameters (not a single “magic” slider).

### FFT options in this browser stack

| Option | Fit for LumaTrace |
|--------|-------------------|
| OpenCV.js `dft` / `idft` / `mulSpectrums` | Preferred if present in the vendored build — same Mat/adapter path. |
| Web Audio / custom JS FFT | Possible but duplicates infrastructure; harder to keep Mat lifecycle consistent. |
| GPU FFT (WebGPU) | Future option; not in current architecture. |

### Runtime probe (Stage 3.4) — actual result

Probed on the vendored OpenCV.js 5.0.0 TechStark build:

| API | Status |
|-----|--------|
| `cv.dft` | **function** |
| `cv.idft` | **undefined** |
| `cv.mulSpectrums` | **undefined** |
| `cv.getGaussianKernel` | **undefined** |
| `frequencyDomainReady` | **false** |

**Decision:** Wiener is **not implemented** and **not shown in the UI**. A forward DFT alone is insufficient for a correct Wiener pipeline. Options for a later stage:

1. Rebuild OpenCV.js with `imgproc`/`core` modules that export `idft` + `mulSpectrums`.
2. Implement spectral multiply + inverse via a carefully tested JS/WebAssembly FFT library, still using explicit Gaussian/motion PSF + regularization `K`.
3. Do **not** label Unsharp Mask or `filter2D` sharpening as Wiener.

### Memory / performance

For an `W×H` float spectrum (complex), working set is roughly several full-size float planes (image, PSF pad, complex DFT buffers). At 12 MP this is tens of MB per buffer and multi-hundred ms on main-thread WASM — acceptable only with size caps or later Workers (Workers not introduced in 3.4).

### Conclusion (Stage 3.4)

Wiener remains a technical proposal only until the missing inverse/spectral APIs are available in the shipped runtime.

## 3. AI Deblurring — research only (no models downloaded)

### Candidates

| Model | Notes | Browser considerations |
|-------|-------|------------------------|
| **MPRNet** (CVPR 2021) | Multi-stage progressive restoration; official deblur weights exist (~13 MB reported for some checkpoints). | PyTorch-first; needs careful ONNX export. Not browser-native. |
| **Restormer** (CVPR 2022) | Strong transformer restoration; motion/defocus variants. | Community ONNX (~55 MB fp16 weights for 512×512 defocus) used with onnxruntime-web / WebGPU. Fixed 512² tiles typical. MIT for Restormer code/weights (verify each export’s NOTICE). |
| Other | NAFNet, MIMO-UNet, etc. | Similar export + tiling + license diligence required. |

### ONNX Runtime Web

- Viable path for a later stage: `onnxruntime-web` with WebGPU/WASM EP.
- Restormer-style models often need **tiling** (e.g. 512×512), overlap blend, and float32 compute even when weights are fp16.
- First-load download (~50–100+ MB) and peak memory are the main UX risks on CPU-only devices.

### Recommendation for a later stage

1. Prefer a **known ONNX export** of Restormer (defocus or motion) with MIT-compatible attribution, or a smaller MPRNet ONNX if export quality is verified.
2. Gate behind an explicit “AI Deblurring (experimental)” panel; lazy-load ORT + model.
3. Enforce max dimension / tile; never claim offline restoration without disclosing model size and license.
4. **Do not** fake AI with Unsharp Mask.

No AI models or ONNX Runtime packages were added in Stage 3.4.
