# Stage 5.5A — NAFNet Production Integration Audit & Plan

**Date:** 2026-12-08  
**Scope:** Audit only. **No production code, UI, weights, or gate changes in this stage.**  
**Goal:** Exact plan to wire verified NAFNet-GoPro-width32 into LumaTrace as an explicit, user-triggered AI Deblur method.

---

## 1. Executive summary

The NAFNet stack from Stage 5.2D is already implemented and isolated:

| Layer | Path | Status |
|-------|------|--------|
| Model | `vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx` | Vendored, SHA pinned |
| Adapter | `core/adapters/nafnet-deblur-adapter.js` | Complete; **not** engine-registered |
| Gates | `core/quality/nafnet-quality-gates.js` | Calibrated; **must stay unchanged** |
| Worker host | `core/workers/nafnet-worker-core.js` | INIT / DEBLUR / CANCEL |
| Worker entry | `core/workers/nafnet-deblur.worker.js` | Module Worker |
| Client | `core/workers/nafnet-deblur-client.js` | Hard cancel via terminate |
| Engine / UI | — | **Not connected** |

**AI Upscale ×4** (`ai-upscale-x4`) is the proven template for: `sourceOnly` + async `process()` + dedicated Worker client + `runUiEnhancementAsync` + AbortSignal + generation/stale guards + Compare/Export.

**Integration recommendation:** mirror Upscale’s method/provider pattern for NAFNet; do **not** share the SR Worker or session; do **not** auto-route from Auto/Balanced or any Blur Analyzer.

**Stop after this document — await approval before Stage 5.5B implementation.**

---

## 2. Existing NAFNet inventory (inspected)

### 2.1 Adapter (`nafnet-deblur-adapter.js`)

- **Contract:** RGBA8 ImageFrame → same-size RGBA8; NCHW RGB `[0,1]`; pad H/W to ×16 (zero right/bottom); gates on **raw** crop; clamp only after accept; alpha copied byte-exact from source copy.
- **Model:** `NAFNET_MODEL` — id `nafnet-gopro-w32`, URL `/vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx`, SHA-256 `4edd6e10…7936`, ORT Web **1.31.1** WASM only.
- **Limits (existing — do not relax):**
  - Default max area: **256×256** pixels (`DEFAULT_MAX_INPUT_PIXELS`)
  - Hard max area: **384×384** pixels (`HARD_MAX_INPUT_PIXELS`)
  - Main-thread max area: **64×64** (forces Worker for real photos)
- **No tiling / no resize / no fallback** inside the adapter.
- **Quality reject:** `createErrorResult` with `code: 'NAFNET_QUALITY_REJECTED'`, `image: null`, full `qualityGates` + clipping in `meta`.
- **Note:** Adapter meta currently stamps `methodId: 'ai-deblur-nafnet'`. Production ID must become **`ai-deblur-nafnet-gopro-w32`** (small adapter meta string change in implementation stage — not a gate/threshold change).

### 2.2 Quality gates (`nafnet-quality-gates.js`)

- Gate A: finite / NaN-Inf (hard reject)
- Gate B: `clipPct` / `maxAbs` thresholds calibrated from 5.2C (**do not weaken**)
- Gate C: residual diagnostics (diagnostic-only)
- Gate D: acceptance decision aggregation
- **Integration rule:** call path already inside adapter; method layer must **not** re-threshold or bypass.

### 2.3 Worker + client

| Message | Role |
|---------|------|
| `INIT` | Load ORT + model; SHA verify |
| `DEBLUR` | Transferable RGBA buffer → `deblurImageFrame` |
| `CANCEL` | Soft mark; client **terminates** worker for hard cancel (WASM sync) |
| `PROGRESS` | `initialize` / `preprocess` / `inference` / `complete` |
| `SUCCESS` | ok result with transferable output buffer |
| `ERROR` | init/runtime failure **or** `result` payload with `ok:false` (quality reject) |

Client behavior of interest:

- One in-flight request; queue otherwise.
- `transferInput: false` recommended (like Upscale) so caller/original frame stays intact.
- Quality reject: `ERROR` + `data.result` → client **resolves** with `ProcessingResult { ok:false, image:null }` (does not throw).
- Hard cancel / timeout: reject with `CANCELLED` / `WORKER_TIMEOUT`; worker respawned.

Independent of SR client (`createSuperResolutionWorkerClient`).

### 2.4 Tests already present (reuse)

- `scripts/nafnet/verify-nafnet-adapter.mjs`
- `scripts/nafnet/verify-nafnet-worker.mjs`
- `package.json` scripts `test:nafnet:*`

---

## 3. Engine, pipeline, Upscale patterns (inspected)

### 3.1 Registry / engine

- `createEnhancementEngine()` registers builtins, CLAHE, denoising, **deblurring** (today = Unsharp only via `registerDeblurringMethods`), then Super Resolution.
- Async methods: `method.async === true` → `process()` returns `Promise`; pipeline returns `Promise<ProcessingResult>`.
- `sourceOnly: true` → must be first pipeline step; intended for ops that read the **original** source.
- `preservesInput: true` → Upscale avoids cloning when safe; NAFNet adapter already copies RGBA internally.
- `runUiEnhancementAsync`: AbortController generation; **SUPERSEDED** if stale; `onProgress` + `signal` passed in context.

### 3.2 Pipeline (`pipeline.js`)

- `cloneOriginal: true` on engine `run` (UI path).
- Async reject path maps `err.code` into `ProcessingResult.errors` (`CANCELLED`, `SR_*`, etc.).
- Quality-reject path for NAFNet should prefer **resolved** `ok:false` (like client today) **or** throw with `NAFNET_QUALITY_REJECTED` — plan chooses **explicit mapping in the method** (see §5).

### 3.3 Upscale method template (`super-resolution.js`)

Pattern to copy:

1. `create*Provider` owning optional Worker client + `dispose()`.
2. `register*Method(registry, { provider })`.
3. `validateParams` / `isCompatible` / `process` async.
4. `workerCapable: true`, `async: true`, `sourceOnly: true`, `preservesInput: true`.
5. Progress: `{ methodId, stepIndex, requestId, stage, percent, … }`.
6. Never run inference on the main thread (Worker required).

### 3.4 UI (`frontend/js/app.js` + `frontend/index.html`)

Upscale-specific:

- Dedicated method button + controls panel + progress + cancel.
- `applyFilter` special-cases `ai-upscale-x4` → `applyAiUpscale` → `runUiEnhancementAsync`.
- Separate `AbortController`; cancel terminates via signal → client hard cancel.
- `processGeneration` + `sourceRef` guards; CANCELLED / SUPERSEDED do **not** overwrite Compare/Export.
- Auto **never** selects AI Upscale.

NAFNet needs the same shape under a **new** method id and **new** AbortController (must not share Upscale’s controller).

### 3.5 Script load order (`frontend/index.html`)

Today loads SR client + method, **not** NAFNet client/method. Worker self-loads adapter/gates via ES modules. Main thread only needs:

- `nafnet-deblur-client.js`
- new `methods/nafnet-deblur.js` (or similar)
- registration hook from `deblurring.js` / `engine.js`

---

## 4. Target product contracts

| Contract | Value |
|----------|--------|
| Engine method ID | **`ai-deblur-nafnet-gopro-w32`** |
| Display name | e.g. `AI Deblur (NAFNet GoPro w32)` (final copy in UI stage) |
| Trigger | **Explicit user action only** (Apply on selected method) |
| Auto / Balanced | **Must not** select this method |
| Blur Analyzer | **Out of scope** — diagnostic only; **no** auto-routing into NAFNet |
| Input size | Area ≤ **384×384** hard; UI should prefer/warn above **256×256** |
| Geometry | Output **W×H = input W×H** (pad/crop internal only) |
| Tiling | **Forbidden** |
| Resize / downscale for fit | **Forbidden** |
| Automatic fallback (Unsharp, classical, other AI) | **Forbidden** on reject/fail |
| Gates | Existing module **unchanged** |
| Weights / ORT | Existing vendor paths **unchanged** |
| Compare / Export | Use processed canvas at **original** dimensions when `ok` |

---

## 5. ProcessingResult & quality-gate rejects

### Success

```text
ok: true
image: ImageFrame (same W×H, alpha preserved)
meta.methodMeta[ai-deblur-nafnet-gopro-w32]: modelId, sha256, timings, qualityGates, clipping, …
errors: []
```

### Quality reject (required representation)

| Field | Value |
|-------|--------|
| `ok` | **`false`** |
| `image` | **`null`** (never show clamped garbage) |
| `errors[0].code` | **`NAFNET_QUALITY_REJECTED`** |
| `errors[0].methodId` | `ai-deblur-nafnet-gopro-w32` |
| `meta` | Keep adapter `qualityGates` / `clipping` for diagnostics |

**UI:** toast/status with clear message; **retain** previous successful `state.processed` / Compare / Export (same as Upscale cancel/fail). Do not call `finishSuccess`.

**Method-layer recommendation:**  
If Worker client resolves `{ ok:false, … }`, map to thrown error with `code: 'NAFNET_QUALITY_REJECTED'` **or** return through pipeline fail path consistently with Upscale (`throw` after `setStepMeta`). Prefer **throw with code** so `runUiEnhancementAsync` / pipeline attach `methodId` uniformly — mirror Upscale’s `if (!result.ok) throw srError(...)`.

### Cancel / supersede

| Code | UI |
|------|-----|
| `CANCELLED` | Soft toast; no Compare update |
| `SUPERSEDED` | Silent / idle; no Compare update |
| `INPUT_TOO_LARGE` | Fail before Worker if possible (`isCompatible`) |
| `WORKER_*` / `NAFNET_*` | Fail toast; no Compare update |

---

## 6. Lifecycle: cancel, progress, stale, dispose

| Concern | Plan |
|---------|------|
| Progress | Forward Worker `PROGRESS` via `context.onProgress`; stages `initialize` \| `preprocess` \| `inference` \| `complete` |
| Cancel | Dedicated `AbortController` in app; `signal` → method → client `cancel()` → **terminate Worker** |
| Stale | Existing `runUiEnhancementAsync` generation + app `processGeneration` + `sourceRef` |
| Source preservation | `sourceOnly` + `transferInput: false` + adapter RGBA copy; `state.original` never mutated |
| Dispose | `engine.releaseNafnetDeblur()` (new) analogous to `releaseSuperResolution()`; page unload optional |
| Coexistence with Upscale | **Two** providers, **two** Workers, **two** sessions; never share ORT session objects |
| Memory | Dispose/idle policy optional later; do not co-init both models eagerly |

---

## 7. Exact files to touch (implementation stage — not this audit)

### Create

| File | Role |
|------|------|
| `core/methods/nafnet-deblur.js` | Provider + `registerNafnetDeblurMethod`; id `ai-deblur-nafnet-gopro-w32` |
| `tests/…` / `scripts/verify-nafnet-engine.mjs` | Engine registration + async ProcessingResult tests (optional companion) |

### Modify

| File | Change |
|------|--------|
| `core/methods/deblurring.js` | Call `registerNafnetDeblurMethod` when available (or engine registers directly like SR) |
| `core/engine.js` | Register NAFNet provider; `planUiEnhancementSteps` branch; `releaseNafnetDeblur`; pass `nafnetDeblur` context options if needed; worker compatibility report |
| `core/enhance.js` | `METHOD_NAMES['ai-deblur-nafnet-gopro-w32']` |
| `core/adapters/nafnet-deblur-adapter.js` | Align meta `methodId` string only → `ai-deblur-nafnet-gopro-w32` (**no** gate/limit/model changes) |
| `frontend/index.html` | Script tags for client + method; method button + controls/progress/cancel (UI stage may be same PR if approved) |
| `frontend/js/app.js` | Select/apply/cancel/progress path mirroring Upscale; **exclude from Auto** |
| `tests/run-tests.mjs` | Registry, params, async, sourceOnly, UI string checks |
| `package.json` | Optional `test:nafnet:engine` |

### Do **not** modify

- `core/quality/nafnet-quality-gates.js` thresholds/logic  
- `vendor/models/nafnet-gopro-w32/*` weights  
- SR adapter / Worker / `ai-upscale-x4` behavior  
- OpenCV methods / Auto / Balanced planners  
- Blur Analyzer (none in production yet)

---

## 8. Proposed method API (implementation contract)

```text
registerNafnetDeblurMethod(registry, { provider? })

method = {
  id: 'ai-deblur-nafnet-gopro-w32',
  async: true,
  workerCapable: true,
  sourceOnly: true,
  preservesInput: true,
  category: 'Deblurring' | 'AI Restoration',
  parameters: {}   // no user knobs in v1
  validateParams: only empty / unknown-key reject
  isCompatible(imageInfo):
    - require positive integer W,H
    - reject if W*H > HARD_MAX (384*384)
  process(frame, params, context):
    - require Worker client
    - check AbortSignal
    - client.deblur(frame, { signal, transferInput:false, timeoutMs?, maxInputPixels?: HARD_MAX })
    - on ok:false → throw NAFNET_QUALITY_REJECTED (or pipeline-equivalent)
    - assert output W/H === input W/H
    - setStepMeta(...)
    - return image
}

context.nafnetDeblur?: { timeoutMs?, maxInputPixels? }  // optional; validate allow-list like superResolution
```

Engine UI plan:

```text
if (active === 'ai-deblur-nafnet-gopro-w32')
  return [{ methodId: 'ai-deblur-nafnet-gopro-w32', params: {}, uiMethod: same }];
```

---

## 9. Source image, Compare, Export

| Step | Behavior |
|------|----------|
| Load | `state.original` unchanged forever for the session image |
| Apply NAFNet | Pipeline clones / method preserves input; result canvas = same W×H |
| Compare | Existing `updateCompare()` uses original vs `state.processed` — works at equal size (unlike Upscale ×4) |
| Export | Existing export of `state.processed` at restored dimensions (= original) |
| Reject / cancel | Leave prior `state.processed` if any; original still available |

No separate “restore original” change required beyond existing clear/reload flows.

---

## 10. Test plan (post-approval)

### Automated

1. Registry: method present, `async`, `sourceOnly`, `workerCapable`.  
2. `validateParams({})` ok; unknown keys fail.  
3. `isCompatible` rejects `385×385` and accepts `384×384` / `256×256`.  
4. `runMethod` success path (fake client) → same-size frame, meta present.  
5. Quality reject path → `ok:false` / `NAFNET_QUALITY_REJECTED`, `image:null`.  
6. AbortSignal → `CANCELLED`.  
7. `runUiEnhancementAsync` supersede → `SUPERSEDED`.  
8. Regression: `ai-upscale-x4` still registered and isolated (`getSuperResolutionProvider` ≠ NAFNet provider).  
9. Existing `test:nafnet:adapter` / `test:nafnet:worker` still pass.

### Manual / browser

1. Image ≤256²: Apply → progress → Compare equal size → Export.  
2. Image between 256² and 384²: warn + allow or block per final UI copy (recommend warn + allow up to hard max).  
3. Image >384² area: blocked before Worker.  
4. Cancel mid-run: no Compare corruption; can Apply again.  
5. Known gate-fail content (`real_img0_as_is` class): reject toast; original intact.  
6. Known motion success: visible restore; alpha unchanged on transparent PNG if tested.  
7. Switch Upscale ↔ NAFNet: both cancel independently; no shared hang.

---

## 11. Regression risks

| Risk | Mitigation |
|------|------------|
| Breaking Upscale Worker | Separate client/provider; no shared globals except ORT **files on disk** |
| Eager double model load OOM | Lazy INIT on first NAFNet Apply; optional dispose when leaving method |
| Auto selecting NAFNet | Explicit exclusion like Upscale |
| Showing rejected clamp garbage | `image:null` + UI fail path |
| Meta id mismatch in tests | Align adapter meta to full method id |
| Main-thread inference | Method must require Worker (reject `WORKER_UNAVAILABLE`) |
| Accidental tiling / resize “help” | Do not add; keep adapter limits |
| Weakening gates for demos | Forbidden |
| Script order bugs | Follow Upscale: client before method before engine |
| Pixel-area vs max-side confusion | Document area limit; UI messaging in px×px terms |

---

## 12. Blur Analyzer (explicit non-coupling)

- Remains a **future diagnostic** component (Stage 5.4B strategy).  
- **Must not** call `runMethod(…, 'ai-deblur-nafnet-gopro-w32')` automatically.  
- Integration stage wires **only** explicit UI Apply.

---

## 13. Suggested implementation sequence (after approval)

1. Align adapter meta `methodId` → `ai-deblur-nafnet-gopro-w32`.  
2. Add `core/methods/nafnet-deblur.js` + engine/deblurring registration + `METHOD_NAMES`.  
3. Engine tests with fake client (no UI).  
4. Load scripts in `frontend/index.html`.  
5. UI card + apply/cancel/progress (copy Upscale patterns; same-size messaging).  
6. Browser smoke + regression suite.  
7. Stop; no Blur Analyzer, no second model, no limit raise.

---

## 14. Approval checkpoint

**This Stage 5.5A audit is complete.**  

No production files were modified to produce this plan.

**Await explicit approval** before Stage 5.5B (implementation).
