# Stage 5.5E — Expand NAFNet Production Limit to 1024×1024

**Date:** 2026-12-08  
**Method:** `ai-deblur-nafnet-gopro-w32`  
**Basis:** `NAFNET_RESOLUTION_BENCHMARK.md` + `nafnet-resolution/results.json`  
**Model / gates / Upscale:** unchanged

---

## 1. Updated limits

| Limit | Before (5.5C/D) | After (5.5E) |
|-------|----------------:|-------------:|
| Max side | 384 px | **1024 px** |
| Max area | 147 456 (384²) | **1 048 576 (1024²)** |
| Default soft (unspecified `maxInputPixels`) | 256² | 256² (unchanged) |
| Inference timeout default | 180 s | **600 s** (headroom for ~100 s @1024²) |
| Worker protocol `MAX_SIDE` / `MAX_PIXELS` | 2048 / 384² | **1024 / 1024²** |
| Tiling / auto-resize / fallback | Forbidden | Forbidden |
| Quality gates | Calibrated 5.2C | **Unchanged** |

---

## 2. Warning thresholds (UI)

Benchmark-informed, not guaranteed:

| Image (max side) | Level | UX |
|------------------|-------|-----|
| ≤ 384 | `normal` | No time warning |
| 385–511 | `notice` | Noticeable longer processing (~10 s+) |
| 512–768 | `slow` | May take **tens of seconds** |
| 769–1024 | `very-slow` | May take **~1–2 minutes or longer** |
| > 1024 side or area | blocked | Hard reject; no resize |

User can always continue after a warning. Apply / Cancel / Progress unchanged.

---

## 3. Files changed

| Path | Change |
|------|--------|
| `core/adapters/nafnet-deblur-adapter.js` | `HARD_MAX` 1024² + side check; `NAFNET_HARD_MAX_INPUT_SIDE`; inference timeout 600 s |
| `core/workers/nafnet-worker-core.js` | Protocol `MAX_SIDE`/`MAX_PIXELS` → 1024 / 1024² |
| `core/methods/nafnet-deblur.js` | Method limits 1024² |
| `core/engine.js` | Worker compatibility risk text |
| `frontend/index.html` | Card copy: 1024×1024 max |
| `frontend/js/app.js` | Validation + tiered Ukrainian time warnings |
| `tests/run-tests.mjs` | Compatibility / UI / protocol tests |
| `tests/browser-smoke.mjs` | 1024 limits + warn-tier checks |
| `scripts/nafnet/verify-nafnet-adapter.mjs` | Hard-max side reject test |
| `scripts/nafnet/verify-nafnet-tiling.mjs` | HARD_MAX assertion |
| `docs/research/NAFNET_1024_PRODUCTION_INTEGRATION.md` | This report |

**Not modified:** quality gates, ONNX weights, Real-ESRGAN / Upscale, CLAHE / denoise / Unsharp, Auto / Balanced.

---

## 4. Worker and adapter

- Dedicated NAFNet Worker retained; large jobs still **Worker-only** (`MAIN_THREAD_MAX` 64²).
- AbortSignal → hard terminate; progress stages unchanged.
- `NAFNET_QUALITY_REJECTED` still resolves with `image: null`.
- Stale-result / `releaseNafnetDeblur` unchanged.
- Client passes `maxInputPixels: HARD_MAX` from the method layer.

---

## 5. Performance and memory (from Stage 5.5D benchmark)

Ryzen 7 3700U · ORT Web 1.31.1 WASM:

| Size | Approx. inference | Notes |
|------|------------------:|-------|
| 384² | ~7–8 s | Prior production max |
| 512² | ~21 s | Interactive with warning |
| 640² | ~19 s | |
| 768² | ~46 s | Slow tier |
| 1024² | ~109 s | Very-slow tier |
| INIT | ~3.5–4.5 s | Once per Worker |

RSS after model load ≈ **+280 MB**; large frames add further heap pressure. Free RAM dipped toward **~1.7 GB** during the research suite — avoid co-loading Upscale + NAFNet eagerly.

---

## 6. Test results

| Suite | Result |
|-------|--------|
| `npm test` | **78 passed, 0 failed** |
| `npm run test:nafnet` | **PASS** (model pin + Node WASM) |
| `npm run test:nafnet:safe` | **PASS** — adapter 17/0, worker 12/0 (hard-max 1024 side reject; motion accepts; `real_img0` / `real_img13` reject; cancel recovers) |
| `npm run test:sr` | **PASS** — SR verify / adapter / worker 56/0, tiling 24/0, engine 18/0 |
| `npm run test:sr:browser` | **PASS** (exit 0; Node↔browser byte parity; no CDN/errors) |
| `npm run test:browser` | **PASS** — AI Deblurring 1024 limits, warn tiers, apply/cancel/quality-reject/Upscale isolation |
| `npm run test:nafnet:browser` | **PASS** — ORT 1.31.1 WASM in Chromium; sessionCreateMs≈3.6 s; 8 inferences |

Unit coverage for 5.5E also asserts compatibility at 384 / 512 / 640 / 768 / 1024 / 1024×768, odd sizes via protocol/adapter paths, RGBA alpha restore, oversize side+area hard reject, and UI warn-tier constants.

---

## 7. Remaining limitations

1. Untiled only — SCA/GAP still forbids production tiling.  
2. WASM cancel = Worker terminate + reload.  
3. Gates = numerical safety, not visual quality.  
4. Motion-blur model; not for defocus.  
5. 1024² may take 1–2+ minutes and stress low free RAM with Upscale.  
6. Auto / Balanced still never select NAFNet.

---

## 8. Completion checklist

1. Files changed — listed in §3.  
2. Old → new limits — 384² → **1024²**.  
3. Worker/adapter — protocol + hard max + timeout aligned.  
4. UI — 1024 copy + tiered warnings; no silent resize.  
5–7. Tests / browser / perf — see §5–§6.  
8. Unresolved — none blocking; memory coexistence with Upscale remains an operational caution.
