# Stage 5.5B — NAFNet Engine Integration

**Date:** 2026-12-08  
**Method ID:** `ai-deblur-nafnet-gopro-w32`  
**Display name:** AI Deblurring — NAFNet GoPro  
**Category:** `deblurring`  
**Scope:** Engine registration only. **No UI changes.** No model / gate / Upscale changes beyond adapter meta `methodId` alignment.

---

## 1. Summary

Verified NAFNet-GoPro-width32 is registered as a separate asynchronous enhancement method. It reuses the existing adapter, Worker, client, and quality gates. Execution is Worker-only via `runUiEnhancementAsync` / `runMethod`, with `sourceOnly`, AbortSignal cancel, progress, stale-result protection, and `releaseNafnetDeblur()`.

UI wiring is deferred to a later stage. Blur Analyzer is not implemented. Auto / Balanced do not select NAFNet.

---

## 2. Files created and modified

### Created

| Path | Role |
|------|------|
| `core/methods/nafnet-deblur.js` | Provider + `registerNafnetDeblurMethod` |
| `scripts/nafnet/verify-nafnet-engine.mjs` | Focused engine registration / ProcessingResult tests (fake client) |
| `docs/research/NAFNET_ENGINE_INTEGRATION.md` | This report |

### Modified

| Path | Change |
|------|--------|
| `core/engine.js` | Register NAFNet provider; `planUiEnhancementSteps` branch; `getNafnetDeblurProvider` / `releaseNafnetDeblur`; pass `nafnetDeblur` context; worker report |
| `core/enhance.js` | `METHOD_NAMES['ai-deblur-nafnet-gopro-w32']` |
| `core/adapters/nafnet-deblur-adapter.js` | Meta `methodId` → `ai-deblur-nafnet-gopro-w32` only |
| `core/workers/nafnet-deblur-client.js` | AbortSignal wiring; thenable `{requestId,promise,cancel}` handle; `getState()` |
| `core/methods/deblurring.js` | Comment: NAFNet registered by engine facade (like Upscale) |
| `tests/run-tests.mjs` | Load NAFNet modules; registry / lifecycle / isolation tests |
| `tests/nafnet-model-verify.mjs` | Expect engine registration under production id |
| `package.json` | `test:nafnet:engine` |

### Not modified (by design)

- `core/quality/nafnet-quality-gates.js`
- `vendor/models/nafnet-gopro-w32/*`
- AI Upscale ×4 / Real-ESRGAN Worker / model
- CLAHE, Denoising, Unsharp Mask, Auto / Balanced planners
- `frontend/index.html`, `frontend/js/app.js`

---

## 3. Engine registration details

| Field | Value |
|-------|--------|
| Method ID | `ai-deblur-nafnet-gopro-w32` |
| Name | AI Deblurring — NAFNet GoPro |
| Category | `deblurring` |
| Flags | `async`, `workerCapable`, `sourceOnly`, `preservesInput` |
| Limits | max side **384**, max area **384×384** |
| Parameters | none (unknown keys rejected) |
| Planner | `planUiEnhancementSteps('ai-deblur-nafnet-gopro-w32')` → single step, empty params |
| Auto / Balanced | unchanged `basic-adjust` plans |

Provider injection (mirror Upscale):

```js
createEnhancementEngine({
  nafnetDeblur: { client } | { createClient } | { provider }
})
```

Default path uses `getSharedNafnetDeblurProvider()` → `createNafnetDeblurWorkerClient` when `Worker` exists; otherwise `WORKER_UNAVAILABLE` (never main-thread inference).

---

## 4. Worker lifecycle

| Concern | Behavior |
|---------|----------|
| Ownership | Separate `nafnetProvider` from `srProvider`; separate ONNX session |
| Lazy init | Worker created on first `deblur()` |
| Progress | Stages `initialize` / `preprocess` / `inference` / `complete` → `context.onProgress` |
| Cancel | `AbortSignal` → client `cancel(requestId)` → hard **terminate** Worker; next call respawns |
| Soft reject | Quality reject resolves as ProcessingResult `ok:false`; method **throws** `NAFNET_QUALITY_REJECTED` so pipeline attaches `methodId` |
| Dispose | `engine.releaseNafnetDeblur()` → provider `dispose()`; next request recreates client |
| Source | `transferInput: false`; adapter RGBA copy; `preservesInput` skips pipeline clone |
| Stale | Existing `runUiEnhancementAsync` generation → `SUPERSEDED` |

---

## 5. Error handling

| Code | When |
|------|------|
| `INCOMPATIBLE` | `isCompatible` rejects (side > 384 or area > 384²) before Worker |
| `INPUT_TOO_LARGE` | Defense in `process` size check |
| `INVALID_PARAMS` | Unknown method params or unknown `nafnetDeblur` context keys |
| `CANCELLED` | AbortSignal / hard cancel |
| `SUPERSEDED` | Newer `runUiEnhancementAsync` generation |
| `NAFNET_QUALITY_REJECTED` | Gates reject; `ok:false`, `image:null`, diagnostics in `methodMeta` |
| `NAFNET_INVALID_OUTPUT` | Output W/H ≠ input |
| `WORKER_UNAVAILABLE` | No Worker / client factory |
| `WORKER_*` / `NAFNET_*` | Propagated from client / adapter |

Quality-reject contract: never publish rejected pixels as success.

---

## 6. Test results

| Suite | Result |
|-------|--------|
| `npm test` | **76 passed, 0 failed** (includes NAFNet engine fake-client suite) |
| `npm run test:nafnet` | **PASS** (model verify + WASM) |
| `npm run test:nafnet:safe` | **PASS** (adapter 16 + worker 12) |
| `npm run test:nafnet:engine` | **5 passed, 0 failed** |
| `npm run test:sr` | **PASS** (adapter/worker/tiling/engine real-model) |
| `npm run test:sr:browser` | **PASS** |

Covered in Node tests: registration, success path, quality reject, oversize, cancel, worker failure, supersede, source immutability, metadata, Upscale isolation, `releaseNafnetDeblur`, Auto/Balanced exclusion.

---

## 7. Regression results

- AI Upscale ×4 still registered; fake-client and real-worker SR engine suites green.
- NAFNet and Upscale providers are distinct objects; concurrent fake-client calls do not cross.
- CLAHE / denoise / Unsharp / Auto / Balanced planners unchanged.
- UI still has **no** NAFNet method button (`data-method="ai-deblur-nafnet-gopro-w32"` absent from `index.html`).
- Model SHA-256 pin and quality-gate thresholds unchanged.

---

## 8. Remaining limitations

1. **No UI** — browser app does not load `nafnet-deblur-client.js` / `nafnet-deblur.js` yet; method is engine-ready for Node / future UI stage only.
2. **Hard size cap** — max 384×384 (side and area); no tiling / resize / fallback.
3. **WASM cancel** — inference is non-preemptible inside a live Worker; cancel = terminate + reload.
4. **Gates ≠ visual quality** — numerical safety only; known motion successes vs catastrophic rejects unchanged.
5. **Blur Analyzer** — not started; must not auto-route to NAFNet.
6. **Dual-model memory** — Upscale + NAFNet sessions are independent; avoid eager co-init on constrained devices.

---

## 9. Approval checkpoint

**Stage 5.5B complete.** Stopped before UI integration.
