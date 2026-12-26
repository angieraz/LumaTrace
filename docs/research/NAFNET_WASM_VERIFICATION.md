# Stage 5.2B — NAFNet ONNX Runtime Web WASM Verification

**Date:** 2026-12-08  
**Runtime:** vendored ONNX Runtime Web **1.31.1** (`vendor/onnxruntime/`), WASM EP, `numThreads=1`  
**Model:** `vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx`  
**SHA-256:** `4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936` (unchanged from 5.2A)

## Final verdict

### VERIFIED

Real inference succeeds in **both** Node (ORT Web WASM) and headless Chromium (same local assets). No CDN. No console/page/request failures. Model hash and I/O contract match Stage 5.2A. Upscale / engine / UI untouched.

---

## 1. Infrastructure reused (not modified)

| Asset | Role |
|---|---|
| `vendor/onnxruntime/ort.wasm.min.mjs` (+ simd-threaded `.mjs`/`.wasm`) | Same ORT 1.31.1 as AI Upscale |
| `scripts/dev-server.mjs` | Local static server for browser runner |
| Playwright (existing `node_modules`) | Headless Chromium |
| SR verify conventions | Child-process hard wall-clock, pinned SHA-256, isolated HTML |

**Not used / not changed:** `onnx-runtime-adapter.js`, SR adapter/worker/engine, frontend UI. NAFNet verification loads ORT directly in an isolated harness.

## 2. Padding strategy (official NAFNet)

Upstream `NAFNet.check_image_size` (`basicsr/models/archs/NAFNet_arch.py`):

```python
x = F.pad(x, (0, mod_pad_w, 0, mod_pad_h))
```

PyTorch `F.pad` default is **constant 0**. Pad is applied on the **right** and **bottom** only so H/W become multiples of `padder_size = 2 ** num_encoders = 16`. Output is cropped back to the original H/W.

This harness mirrors that exactly (`padNchwZero` in `scripts/nafnet/nafnet-wasm-lib.mjs`). Reflection padding was **not** assumed.

## 3. Preprocess / postprocess (harness only)

1. RGBA uint8 → drop A → RGB  
2. `/255` → float32 `[0,1]`  
3. HWC → NCHW  
4. Zero-pad H/W to ×16 (record `padH`/`padW`)  
5. `session.run` with `input` / `output`  
6. Crop padded output to original size  
7. Assert finite values; consumer clamp deferred to later stages  

## 4. Node WASM results

Command: `node scripts/nafnet/verify-nafnet-wasm.mjs`  
Also: `npm run test:nafnet`

| Check | Result |
|---|---|
| ORT version | **1.31.1** |
| Session create | ~**3.3–3.4 s** |
| I/O | `input` / `output`, float32, shape `[1,3,height,width]` |
| Failures | **0** |

### Inference timings (representative Node run)

| Input HxW | Padded | Infer ms | Output range (uncropped crop of valid region) |
|---|---|---|---|
| 16×16 | 16×16 | ~124 | [−0.055, 1.083] |
| 32×32 | 32×32 | ~88–125 | [−1.37, 3.67] |
| 64×64 | 64×64 | ~171–214 | [−8.2, 19.2] |
| 128×128 | 128×128 | ~778–810 | [−56.9, 124.1] |
| 256×256 | 256×256 | ~4616–4938 | [−82.3, 145.8] |
| 100×80 | 112×80 (`padH=12`) | ~312–338 | finite |
| 255×255 | 256×256 (`padH=1,padW=1`) | ~4681–4709 | finite |
| 37×19 | 48×32 | ~79–82 | finite |
| RGBA 37×51 path | 48×64 | ~122–126 | finite |

All nontrivial sizes produced output **≠** input (network is active). Values are **finite**; large excursions on synthetic checker inputs are expected for an unclamped residual CNN — **clamp to `[0,1]` before u8** in a future Worker/UI stage.

## 5. Browser WASM results

Command: `node scripts/nafnet/run-nafnet-wasm-browser.mjs` → `tests/nafnet-wasm-browser.html`  
Also: `npm run test:nafnet:browser`

| Check | Result |
|---|---|
| Status | `ok` |
| ORT | 1.31.1 |
| Model SHA-256 | matches pin |
| Session create | ~**3220 ms** |
| Inferences | 8 aligned/padded + RGBA path — all ok |
| Page errors / console errors | **none** |
| Failed / 4xx requests | **none** |
| CDN / external URLs | **none** (only local `127.0.0.1` ORT + model) |
| Sample 256×256 infer | ~**4877 ms** |

Requests observed (local only): HTML, `nafnet-wasm-lib.mjs`, `ort.wasm.min.mjs`, model (×2 fetch for hash + session), `ort-wasm-simd-threaded.mjs`, `.wasm`.

## 6. Regression suite

| Command | Result |
|---|---|
| `npm test` | 65 passed, 0 failed |
| `npm run test:sr` | all SR stages passed |
| `npm run test:nafnet` | 5.2A hash smoke + Node WASM passed |
| `npm run test:nafnet:browser` | passed |

## 7. Deliverables

| Path | Purpose |
|---|---|
| `scripts/nafnet/nafnet-wasm-lib.mjs` | Shared pad/preprocess/stats |
| `scripts/nafnet/verify-nafnet-wasm.mjs` | Node ORT Web WASM verify |
| `tests/nafnet-wasm-browser.html` | Isolated browser page |
| `scripts/nafnet/run-nafnet-wasm-browser.mjs` | Playwright runner |
| `docs/research/NAFNET_WASM_VERIFICATION.md` | This report |
| `package.json` → `test:nafnet`, `test:nafnet:browser` | npm entry points |

## 8. Known limitations (for later stages)

1. **No Worker / engine / UI** in 5.2B — main-thread browser inference only in the isolated page.  
2. **Unclamped outputs** can leave `[0,1]` on synthetic stress inputs; clamp at display/export.  
3. **Memory / tiling** for full-resolution photos not measured here; 256² ≈ 5 s single-thread WASM is a planning signal for tile sizes.  
4. **Node vs browser numerical bit-identity** not asserted (both run successfully with matching contract and similar timings/ranges).  
5. Do not co-load SR + NAFNet sessions without a memory budget study.

## 9. Stop

Stage 5.2B complete. Do **not** start Worker integration or UI automatically.
