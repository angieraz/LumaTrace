# LumaTrace Stage 4.1 — AI Super-Resolution Research & Technical Feasibility

**Status:** Research only. No runtime code, UI, dependencies, or model downloads in this stage.  
**Date:** 2026-12-08  
**Product constraint:** LumaTrace will expose **only AI Super-Resolution ×4** (no 2× mode, no interpolation substitute labeled as AI).

Evidence labels used below:

- **Verified** — confirmed from the current LumaTrace repository or from primary upstream pages fetched during this stage.
- **Reported** — stated by third-party exporters / blogs / npm docs; not re-downloaded or re-hashed here.
- **Estimate** — reasoned projection; not measured on the target machine in this stage.
- **Unknown** — not determined; must not be treated as fact.

---

## 1. Executive summary

LumaTrace currently has a mature classical enhancement stack (CLAHE, denoising, Unsharp Mask) on a registry/pipeline/`ImageFrame` architecture with local OpenCV.js. **There is no existing AI Super-Resolution, ONNX Runtime, Worker, or `vendor/models` implementation to reuse.**

Two native **4×** Real-ESRGAN candidates were evaluated:

| Candidate | Architecture | Typical ONNX size (fp32) | Browser practicality |
|-----------|--------------|--------------------------|----------------------|
| **realesr-general-x4v3** | SRVGGNetCompact (~1.2M params) | ~4.6–4.9 MB (**Reported**) | High |
| **RealESRGAN_x4plus** | RRDBNet 23 blocks (~16.7M params) | ~64–67 MB (**Reported**) | Medium–low on constrained RAM/CPU |

**Recommendation for Stage 4.2 initial implementation:**  
**Real-ESRGAN `realesr-general-x4v3` (native 4×)** via a provenance-documented ONNX export (prefer CoderViking / Tinier-class exports with SHA-256, opset 17, NCHW RGB `[0,1]`).

**Why not x4plus first:** higher reconstruction quality is **Reported** for many photo cases, but model size, activation memory, and WASM cost are poorly matched to the documented hardware baseline (Ryzen 7 3700U, ~4 GB free RAM). x4plus remains a later quality upgrade if WebGPU + tiling prove stable.

**Stage 4.2 can safely begin** with a scoped prototype: local `onnxruntime-web` pin, vendored ×4v3 ONNX, WASM path first, tiled inference, Worker, registry method `ai-upscale-x4` — without touching CLAHE/denoising/Unsharp.

---

## 2. Existing project architecture audit

### Verified layout (inspected)

| Path | Role |
|------|------|
| `core/image-frame.js` | `buffer` / `canvas` frames; clone; pixel access |
| `core/result.js` | `ProcessingResult` (`ok`, `image`, `steps`, `errors`, `meta`) |
| `core/registry.js` | Method registration / validation / compatibility |
| `core/pipeline.js` | Sequential steps; **clones original**; never mutates source |
| `core/engine.js` | Facade; `planUiEnhancementSteps`; registers builtins + CLAHE + denoising + deblurring |
| `core/adapters/opencv-adapter.js` | RGBA ↔ `cv.Mat`; alpha extract/merge; resource tracking |
| `core/opencv/opencv-loader.js` | Singleton `ensureOpenCv()` promise |
| `core/methods/*` | CLAHE, median/Gaussian/bilateral, Unsharp Mask |
| `frontend/js/app.js` | Method panels; async OpenCV init; `processGeneration` stale-result guard |
| `package.json` | Scripts only: `start`, `test`, `test:browser`, `test:opencv` — **no ML deps** |
| `vendor/opencv/` | Local OpenCV.js 5.0.0 + WASM only |

### Verified absences

- No `core/workers/` directory.
- No `vendor/models/`.
- No `onnxruntime-web` under `node_modules` (check: **ORT absent**).
- No `.onnx` artifacts in the repository.
- Grep of docs/code: AI Super-Resolution / Real-ESRGAN / ORT appear only as **future research notes** in `DEBLURRING_RESEARCH.md`, not as implementations.

### Reusable components for Stage 4.2

| Component | Reuse |
|-----------|-------|
| Registry + method interface | Register `ai-upscale-x4` as a new method (`category: 'super-resolution'`) |
| Pipeline / ProcessingResult | Same contracts; SR returns a **larger** `ImageFrame` |
| ImageFrame buffer path | Preferred for NCHW tensor packing / unpacking |
| Alpha handling pattern | Same idea as OpenCV adapter: process RGB; upscale alpha separately (bilinear or model-as-gray — product decision) |
| UI async patterns | Mirror CLAHE: lazy init, loading/processing status, duplicate-click guard, generation token |
| Dev server MIME | Already serves `.wasm`; Stage 4.2 must also serve ORT assets + `.onnx` |

### Not reusable as SR

- OpenCV resize / Canvas `drawImage` scaling — must **not** be labeled AI Super-Resolution.
- Existing `sharp` / Unsharp Mask — sharpening only; does not increase resolution.

Architecture docs (`docs/architecture.md`) still describe Stage 2 layout; Stage 3 methods exist but the **extension model** (register new methods) remains valid.

---

## 3. Existing AI / ONNX implementation audit

**Verified:** none.

Prior research only:

- Stage 3.4 `DEBLURRING_RESEARCH.md` mentions onnxruntime-web / Restormer for **deblurring**, not Super-Resolution, and explicitly states no models were downloaded.

There is nothing to duplicate or migrate. Stage 4.2 starts greenfield for ONNX.

---

## 4. Model comparison

### Upstream projects (**Verified**)

- Repository: [xinntao/Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) — **BSD-3-Clause**.
- Official checkpoints (GitHub Releases):
  - `realesr-general-x4v3.pth` — [v0.2.5.0](https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth)
  - `RealESRGAN_x4plus.pth` — [v0.1.0](https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth)

Upstream notes (**Reported** from release notes): general-x4v3 is a **tiny** general model; performance “may be limited” vs larger networks; supports denoise-strength blending with a companion WDN checkpoint (out of scope for fixed ×4 UI unless Stage 4.2+ adds an optional denoise slider — **not required** for product ×4).

### A. Real-ESRGAN general-x4v3

| Property | Value | Evidence |
|----------|-------|----------|
| Architecture | SRVGGNetCompact, 4× PixelShuffle | Upstream + export scripts (**Reported**) |
| Params | ~1.2M | Tinier / CoderViking cards (**Reported**) |
| Scale | Native **4×** | Required; matches product |
| Official PTH SHA-256 | `8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292` | CoderViking / vlad-grig cards (**Reported**; not re-hashed here) |

**Recommended ONNX artifact (community export with strong provenance):**  
[CoderViking/realesr-general-x4v3-onnx](https://huggingface.co/CoderViking/realesr-general-x4v3-onnx)

| Field | Value | Evidence |
|-------|-------|----------|
| File | `realesr-general-x4v3.onnx` | HF page (**Reported**) |
| Size | 4.87 MB | HF (**Reported**) |
| ONNX SHA-256 | `1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112` | HF blob page (**Reported**) |
| Precision | FP32 | Export script (**Reported**) |
| Opset | 17 | (**Reported**) |
| Input name | `input` | (**Reported**) |
| Output name | `output` | (**Reported**) |
| Input shape | `float32 [1, 3, H, W]` NCHW, **dynamic H/W** | (**Reported**) |
| Output shape | `float32 [1, 3, 4H, 4W]` | (**Reported**) |
| Color / range | RGB, input `[0,1]`; clamp output at consumer | (**Reported**) |
| Operators | `Add, Constant, Conv, DepthToSpace, PRelu, Resize` | CoderViking claims WASM+WebGPU friendly (**Reported**) |
| Parity | max abs ≤ 5.5e-6 vs PyTorch on sample sizes | (**Reported**) |
| License | BSD-3-Clause inherited | (**Reported**; see §6) |

**Alternate trustworthy export:** [jonathanst29/tinier-upscale-models](https://huggingface.co/jonathanst29/tinier-upscale-models) — same contract; size listed 4.6 MB; used in production browser upscaler (**Reported**). Treat as a **different byte artifact** until SHA-256 compared in Stage 4.2.

**FP16:** [vlad-grig/realesr-general-x4v3-onnx](https://huggingface.co/vlad-grig/realesr-general-x4v3-onnx) lists `model_fp16.onnx` ~2.4 MB and `model.onnx` ~4.9 MB (**Reported**). Useful for WebGPU `shader-f16`; keep FP32 as WASM baseline.

### B. Real-ESRGAN x4plus

| Property | Value | Evidence |
|----------|-------|----------|
| Architecture | RRDBNet, 23 residual-in-residual dense blocks | Upstream (**Verified** intent) |
| Params | ~16.7M | Tinier card (**Reported**) |
| Scale | Native **4×** | Required |
| Official PTH SHA-256 | `4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1` | Multiple exporters (**Reported**) |

**Recommended ONNX artifact (documented converter + hashes):**  
[skillsafe-ai/realesrgan-x4plus](https://huggingface.co/skillsafe-ai/realesrgan-x4plus)

| File | Size | SHA-256 | Notes |
|------|------|---------|-------|
| `model.onnx` (fp32) | 63.95 MB | `4851ec156207d271f5328605d0582eeb851e656227da8aca093ced9e60789291` | (**Reported**) |
| `model_fp16.onnx` | 32.19 MB | `38fe853c9cd8e1d6fd0ff387f2d43c51c1352feb9d7b3e2533d4c07b1b932f68` | WebGPU-oriented (**Reported**) |

Contract (**Reported**): `input` / `output`, float32 IO, NCHW RGB, opset 17, dynamic H/W, output ≈ `[0,1]` (clamp).

**Other exports are not byte-identical** (e.g. othytenk lists different SHA-256 for fp16/fp32). Stage 4.2 must pin **one** artifact by hash.

### Comparison matrix (product criteria)

| Criterion | general-x4v3 | x4plus | Notes |
|-----------|--------------|--------|-------|
| Reconstruction quality | Good for size; limited vs RRDB | Higher capacity | Upstream: x4v3 “may be limited” (**Reported**) |
| Fine detail | Adequate | Stronger | **Estimate** pending Stage 4.2 visual A/B |
| Artifacts / over-texture | Often cleaner / softer | Can hallucinate more texture | **Estimate** |
| Natural appearance | Favorable for general photos | Can look “AI-sharp” | **Estimate** |
| Model size | ~5 MB | ~64 MB fp32 / ~32 MB fp16 | **Reported** |
| CPU / WASM speed | Practical for tiles | Very slow (e.g. ~245 s per input MP on M1 WASM, **Reported** elsewhere) | Not measured on Ryzen here |
| RAM | Fits constrained free RAM | Risky with large activations + 4× output | **Estimate** |
| WebGPU compatibility | Simple ops; claimed dual EP | Heavier graph; fp16 needs `shader-f16` | **Reported** |
| WASM compatibility | Full op coverage expected | Full coverage expected; cost high | WASM supports all ONNX ops (**Verified** ORT docs) |
| Deploy complexity | Low | Higher download + memory UX | |

---

## 5. Exact ONNX artifact recommendations

### Primary (Stage 4.2)

1. **Model:** Real-ESRGAN **general-x4v3** (native 4×).  
2. **Preferred file:** CoderViking `realesr-general-x4v3.onnx`  
   - SHA-256 (**Reported**): `1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112`  
3. **Stage 4.2 verification steps (when downloads are allowed):**  
   - Re-download official `.pth` and confirm PTH SHA-256.  
   - Optionally re-export with published script **or** vendor the HF ONNX and verify ONNX SHA-256.  
   - Run numerical parity on fixed random tensors.  
4. **Do not** treat Tinier / vlad-grig / CoderViking files as interchangeable without hash comparison.

### Secondary (optional later quality tier — not Stage 4.2 UI)

- SkillSafe `realesrgan-x4plus` `model.onnx` / `model_fp16.onnx` with hashes above.  
- Only expose if product later adds a “Quality (slower)” mode — **conflicts with current “ONLY ×4 one operation” UI**, so keep as engineering option, not UI fork, unless product expands.

### Rejected for product labeling

- Any 2× Real-ESRGAN variant.  
- ×4 then downscale-to-2× workflows presented as modes.  
- Bicubic / Lanczos / Canvas upscale labeled as AI.

---

## 6. License and provenance

| Artifact | Licence posture | Notes |
|----------|-----------------|-------|
| Real-ESRGAN code + release weights | BSD-3-Clause (repo LICENSE) | **Verified** repo license |
| Weight licence clarification | Community treats weights as BSD-3; author confirmation incomplete | **Reported** (open issues cited by third parties) — **low risk**, retain NOTICE |
| ONNX re-exports | Inherit BSD-3 + attribution | Must ship copyright + LICENSE text |
| Training data (DF2K/DIV2K) | Academic dataset terms | Open legal question whether they bind weights; document as **Unknown / residual risk** |

**Required for Stage 4.2 packaging:** `vendor/models/NOTICE` (or similar) with Xintao Wang copyright, Real-ESRGAN URL, ONNX exporter credit, and pinned SHA-256.

---

## 7. ONNX Runtime Web compatibility

### Current stable package (**Verified** npm, 2026-12-08 fetch)

- Package: `onnxruntime-web`  
- Version observed: **1.31.1** (MIT)  
- Docs: https://onnxruntime.ai/docs/tutorials/web/

### WASM (CPU)

| Topic | Finding |
|-------|---------|
| Role | Default CPU EP; full ONNX operator coverage |
| Browsers | Chrome/Edge/Firefox/Safari (**Verified** ORT compatibility table) |
| Threading | Multi-thread WASM needs COOP/COEP or appropriate headers for `SharedArrayBuffer` — **must be designed** for `scripts/dev-server.mjs` / production hosting |
| Offline | After npm install + local WASM binaries + local model: yes |
| general-x4v3 | Expected to run (**Estimate** / exporter claims) |
| x4plus | Expected to run but slow (**Estimate** / third-party timings) |

### WebGPU

| Topic | Finding |
|-------|---------|
| Import | `onnxruntime-web/webgpu` + `executionProviders: ['webgpu','wasm']` |
| Windows 10 | Chrome/Edge Chromium ≥113; FP16 needs Chrome ≥121 / Edge ≥122 (**Verified** ORT table) |
| Operator coverage | **Subset only** — experimental; fallback to WASM for unsupported ops |
| general-x4v3 ops | Simple Conv/PRelu/DepthToSpace/Resize — favorable (**Reported**) |
| x4plus | More complex; prefer dual EP list; validate in Stage 4.2 |
| FP16 models | Need `shader-f16`; otherwise use FP32 graph |

### Deployment (no CDN at runtime)

Stage 4.2 should:

1. `npm install onnxruntime-web@1.31.1` (or newer pinned) as a **local** dependency.  
2. Copy/serve `dist/*.wasm` (and jsep/webgpu assets as required) from `node_modules` via the local static server — same pattern as OpenCV WASM.  
3. Vendor model under `vendor/models/…`.  
4. Configure `ort.env.wasm.wasmPaths` to local URLs.  
5. Prefer Worker for inference to keep UI responsive.

**Verified:** CDN must not be required during normal operation (product rule).

---

## 8. Hardware feasibility

### Documented baseline (**from Stage 4.1 brief — treat as given**)

- AMD Ryzen 7 3700U, 4C/8T  
- 14 GB RAM  
- ~**4 GB free** during a previous benchmark  
- Windows 10  
- Python 3.11 / prior native ORT CPU environment (if still present) — **not re-validated here**

### Unknowns

- Discrete vs integrated GPU model and **VRAM / shared memory** budget: **Unknown** (do not invent).  
- Exact prior ONNX SR timings on this machine: **not found** in repo docs.

### Practicality estimates (not measured this stage)

| Input size | Output (4×) | general-x4v3 | x4plus |
|------------|-------------|--------------|--------|
| 256×256 | 1024×1024 | WASM: likely interactive with tiles (**Estimate**) | WASM: slow; WebGPU: maybe OK (**Estimate**) |
| 512×512 | 2048×2048 | Feasible with tiles + Worker (**Estimate**) | Heavy; minutes on WASM (**Estimate**) |
| 1024×1024 | 4096×4096 | Feasible if tiled; large canvas/export RAM (**Estimate**) | Risky on 4 GB free (**Estimate**) |
| 2048×2048 | 8192×8192 | Output RGBA alone ≈ 256 MB; likely **impractical** without streaming export (**Estimate**) | **Impractical** on baseline free RAM (**Estimate**) |

**Conclusion:** CPU/WASM **is practical for general-x4v3** on typical photo sizes with tiling. CPU **is not a good primary path for x4plus** on this baseline. WebGPU **may** make x4plus usable later once GPU capability is measured.

---

## 9. Tiled inference architecture (design only)

### Goals

Control peak activation memory; support large inputs; produce exact `4W×4H` reconstruction; avoid seams.

### Tile sizes to evaluate in Stage 4.2 benchmarks

128 / 192 / **256** / 384 (input pixels).

### Recommended starting point for general-x4v3 on Ryzen 3700U

| Parameter | Recommendation | Rationale |
|-----------|----------------|-----------|
| Tile size | **256×256** input | Balance between kernel context and memory (**Estimate**) |
| Overlap (pad) | **8–16 px** (Real-ESRGAN commonly uses ~10 px) | Reduce boundary artifacts (**Reported** practice) |
| Blend | Discard overlap on output (crop to unique region) or linear feather in overlap | Cropping is simpler and matches official inference style |
| Odd sizes | Pad input to tile grid; crop final canvas to `4×origW × 4×origH` | Preserve exact product dimensions |
| Alpha | Upscale alpha with bilinear (or gray-as-RGB through model); merge after RGB SR | Models are RGB-only (**Reported**) |

### Memory sketch (**Estimate**)

For a tile `T×T×3` float32 input + `4T×4T×3` float32 output plus ORT workspace: prefer keeping only one tile in flight in the Worker. Full-image float output for 1024→4096 is large; prefer writing tiles into a final `Uint8ClampedArray` / Canvas incrementally.

### Worker communication

Transfer `ArrayBuffer` tiles; report progress as `completedTiles/totalTiles`; support `AbortController` / generation token consistent with `app.js`.

**Do not implement in Stage 4.1.**

---

## 10. Fixed ×4 output strategy

| Input | Required output |
|-------|-----------------|
| 275×183 | 1100×732 |
| 512×512 | 2048×2048 |
| 1024×768 | 4096×3072 |
| 1920×1080 | 7680×4320 |

### Implementation rules

1. Model must be native 4× (PixelShuffle / DepthToSpace ×4) — **both candidates qualify**.  
2. Validate `outW === inW*4` and `outH === inH*4` after assembly; fail `ProcessingResult` otherwise.  
3. Browser canvas size limits vary; **Chrome often allows large canvases but RAM fails first** — **Unknown** exact limit on this machine. Guard with max-input policy (e.g. refuse or warn above N megapixels).  
4. Export: PNG of 8K frames is memory-heavy; keep existing export API but document risk.  
5. No 2× UI; no post-downscale product mode.

---

## 11. Proposed integration architecture (paths only — not created)

```
core/adapters/onnx-runtime-adapter.js   # session create, EP selection, tensor helpers
core/methods/super-resolution.js        # register ai-upscale-x4; ImageFrame in/out
core/workers/super-resolution.worker.js # tiled inference + progress
vendor/models/realesr-general-x4v3.onnx # pinned artifact + NOTICE
node_modules/onnxruntime-web            # pinned; local WASM paths
```

### Flow

1. UI selects **AI Upscale ×4** (single fixed method).  
2. `await ensureOnnxRuntime()` + lazy model load (singleton session).  
3. Prefer `['webgpu','wasm']`; record which EP actually ran.  
4. Worker tiles → assemble RGBA `ImageFrame` (kind `buffer` or canvas).  
5. Return via pipeline/`runMethod` → existing compare/export.  
6. Always process from **original** `state.original`, not previous SR result (unless user explicitly chains later).

### Compatibility with existing code

- Do **not** alter CLAHE / denoising / Unsharp algorithms.  
- Extend `OPENCV_METHOD_IDS` pattern with `isOnnxMethodId` / separate init — do not overload OpenCV loader.  
- `planUiEnhancementSteps` gains an `ai-upscale-x4` branch (no free parameters beyond optional future denoise strength — default none for v1).

---

## 12. Quality evaluation strategy

### Datasets (licenses must be checked before redistributing images)

| Dataset | Use | Licence note |
|---------|-----|--------------|
| DIV2K | HR references; generate LR by ↓4 | Academic research terms — **do not redistribute** blindly |
| Set5 / Set14 / BSD100 / Urban100 | Classic SR benchmarks | Verify redistribution rights |
| Project-owned photos | Primary demo set | Preferred for UI demos |

### Synthetic / controlled tests

- 64×64 / 256×256 / 512×512 / 1024×1024  
- Bicubic ↓4 from clean HR → AI ×4  
- Grayscale (replicate to RGB)  
- RGBA with transparency  
- Odd sizes (e.g. 275×183)  
- JPEG-compressed LR  
- Noisy LR  

### Metrics

- **PSNR / SSIM** vs HR (reference available)  
- **LPIPS** if a small local metric model is acceptable later (optional)  
- Visual checklist: texture plausibility, ringing, halos, tile seams, faces/text  
- **Do not** treat “larger pixels” as quality proof  

### Model A/B (engineering, not product UI)

Run general-x4v3 vs x4plus on the same LR set offline once both ONNX files are vendored.

---

## 13. Performance benchmark plan (future; strict timeouts)

Compare:

- general-x4v3 vs x4plus  
- WASM vs WebGPU  
- Tile 128 / 192 / 256 / 384  
- Sizes 256² / 512² / 1024² (cap 2048² if RAM allows)

Measure:

- Model fetch/load (local)  
- Session init  
- Per-tile and total inference  
- Assemble + canvas export  
- Peak JS heap if available  
- UI responsiveness (main thread blocked time)

Rules: no indefinite probes; kill after hard timeout; no background leftovers.

---

## 14. Risks and limitations

| Risk | Severity | Mitigation |
|------|----------|------------|
| Hallucinated textures / faces | High | Honest UI copy; fixed ×4 only |
| WASM too slow for x4plus | High | Ship ×4v3 first |
| ~4 GB free RAM | High | Tiling; reject huge inputs; incremental u8 assembly |
| WebGPU missing / incomplete ops | Medium | Dual EP fallback |
| SharedArrayBuffer headers | Medium | Configure COOP/COEP for threaded WASM |
| Canvas / export OOM at 8K | High | Soft max megapixels |
| Licence ambiguity on weights | Low–medium | NOTICE + BSD attribution |
| Different ONNX exports diverge | Medium | Pin SHA-256 |
| No GPU VRAM known | Medium | Measure in 4.2 before promising WebGPU speed |

---

## 15. Final model recommendation

**Select: Real-ESRGAN `realesr-general-x4v3` (native AI Super-Resolution ×4).**

Reasons:

1. Meets the **only ×4** product rule with a genuine neural SR model.  
2. ~5 MB ONNX is deployable offline beside OpenCV WASM.  
3. Operator set is favorable for **WASM + WebGPU**.  
4. Matches constrained **CPU / free-RAM** baseline better than x4plus.  
5. Proven browser SR deployments exist with the same weights family (**Reported**).  
6. x4plus quality upside does **not** justify blocking Stage 4.2 on a 64 MB / high-activation model given unknown GPU headroom.

**x4plus:** keep as documented upgrade candidate after WebGPU benchmarks — not the initial UI model.

---

## 16. Recommended Stage 4.2 implementation sequence

1. Pin `onnxruntime-web` (e.g. 1.31.1); vendor WASM assets; extend dev-server headers/MIME as needed.  
2. Download + SHA-256-verify **general-x4v3** ONNX into `vendor/models/`; write NOTICE.  
3. Implement `onnx-runtime-adapter.js` (lazy session, EP probe, no CDN).  
4. Implement tiled Worker inference + progress/cancel/generation guards.  
5. Register `ai-upscale-x4` method; wire UI group **AI Super-Resolution ×4** (single button, no scale slider).  
6. Alpha + dimension validation tests; odd-size tests; PSNR on synthetic ↓4.  
7. Benchmark WASM (required) and WebGPU (if available) with timeouts.  
8. Only then consider optional x4plus engineering spike — still without changing the single ×4 product mode unless product expands.

---

## Appendix A — Sources

- https://github.com/xinntao/Real-ESRGAN  
- https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE  
- https://github.com/xinntao/Real-ESRGAN/releases (v0.1.0 x4plus; v0.2.5.0 general-x4v3)  
- https://huggingface.co/CoderViking/realesr-general-x4v3-onnx  
- https://huggingface.co/jonathanst29/tinier-upscale-models  
- https://huggingface.co/vlad-grig/realesr-general-x4v3-onnx  
- https://huggingface.co/skillsafe-ai/realesrgan-x4plus  
- https://onnxruntime.ai/docs/tutorials/web/  
- https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html  
- https://www.npmjs.com/package/onnxruntime-web (1.31.1)  
- Local: `docs/architecture.md`, `docs/research/DEBLURRING_RESEARCH.md`, `package.json`, `core/**`, `frontend/**`, `vendor/opencv/**`

## Appendix B — Explicit non-actions of Stage 4.1

No runtime/UI/`package.json` changes; no model downloads; no benchmarks executed; no browser app automation; no OpenCV changes; only this research document was added.
