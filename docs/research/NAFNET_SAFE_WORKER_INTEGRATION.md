# Stage 5.2D — NAFNet Safe Worker Integration

**Date:** 2026-12-08  
**Model:** `vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx`  
**SHA-256:** `4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936`  
**Runtime:** ONNX Runtime Web **1.31.1** WASM only  

## Final verdict

### SAFE WORKER VERIFIED

Isolated adapter + quality gates + dedicated Worker operate correctly on the verified ONNX model. Known Stage 5.2C catastrophic inputs (`real_img0_as_is`, `real_img13_as_is`) are **rejected** before uint8 publish. Known successful motion cases (`realish_img104_shake`, `photo_img1_motion`) are **accepted**. Hard cancel terminates the worker and recovers. Upscale / UI / engine registration were not modified.

**Scientific limit (documented in API meta):** gates are **numerical safety checks**, not a visual-quality classifier. Passing does **not** guarantee successful deblurring.

---

## 1. Files created and modified

### Created

| Path | Role |
|---|---|
| `core/quality/nafnet-quality-gates.js` | Gates A–D on raw float output |
| `core/adapters/nafnet-deblur-adapter.js` | Frame ↔ NAFNet ONNX (pad/crop/alpha/gates) |
| `core/workers/nafnet-worker-core.js` | Transport-agnostic Worker host |
| `core/workers/nafnet-deblur.worker.js` | Browser module Worker entry |
| `core/workers/nafnet-deblur-client.js` | Main-thread client (hard cancel) |
| `scripts/nafnet/node-nafnet-worker.mjs` | Node `worker_threads` entry for tests |
| `scripts/nafnet/verify-nafnet-adapter.mjs` | Adapter + gate + regression tests |
| `scripts/nafnet/verify-nafnet-worker.mjs` | Worker lifecycle tests |
| `docs/research/NAFNET_SAFE_WORKER_INTEGRATION.md` | This report |

### Modified

| Path | Change |
|---|---|
| `package.json` | Added `test:nafnet:adapter`, `test:nafnet:worker`, `test:nafnet:safe` |

**Not modified:** AI Upscale / SR worker / CLAHE / filters / Unsharp / Auto-Balanced / UI / engine registration / ONNX model bytes.

---

## 2. Adapter architecture

`deblurImageFrame(frame, options)` → `ProcessingResult`:

1. Copy source RGBA (never mutate caller buffer).  
2. Enforce untiled limits (default **256²**, hard **384²**, main-thread **64²**).  
3. Ensure ORT 1.31.1 + NAFNet session (SHA-256 verified; wasm EP).  
4. RGBA → NCHW RGB float `[0,1]`.  
5. Zero-pad right/bottom to ×16 (official `F.pad`).  
6. `session.run` → crop to original H×W (**raw floats retained**).  
7. `evaluateNafnetQualityGates(raw, { inputNchw })`.  
8. **Reject** → `ok:false`, `image:null`, `NAFNET_QUALITY_REJECTED` + diagnostics.  
9. **Accept** → clamp → uint8, restore **exact** alpha, same-size frame.

Session state is independent of the Super-Resolution adapter session.

---

## 3. Worker architecture

| Piece | Behavior |
|---|---|
| Messages | `INIT`, `DEBLUR`, `CANCEL` → `PROGRESS`, `SUCCESS`, `ERROR` |
| Assets | Local `/vendor` or `file:` in Node tests only; CDN URLs rejected |
| Session | One NAFNet session per Worker lifetime |
| Cancel | Client **terminates** the Worker (hard cancel during sync WASM); next request respawns + re-INIT |
| Isolation | Separate client/worker from SR; no shared lifecycle |

---

## 4. Quality gate thresholds and evidence

Source: Stage 5.2C `docs/research/nafnet-quality/results.json`  
Split: **74** stable vs **12** catastrophic / high-clip cases.

| Gate | Role | Threshold | Evidence |
|---|---|---|---|
| **A** Numerical integrity | Reject NaN/Inf/bad shape | any non-finite / length mismatch | Structural |
| **B** Clipping risk | Reject unstable raw range | `clipPct > 25` **or** `maxAbs > 2.5` | OK max clip **14.7%**, BAD min **71.1%**; OK maxAbs **≈1.23**, BAD minAbs **≈7.05** |
| **B** Warning (still accept) | Soft signal | `clipPct > 10` or `maxAbs > 1.15` | Below OK extremes with margin |
| **C** Output integrity | **Diagnostic only** | none enforcing | Residual mean/std not stored in 5.2C results — no invented cutoffs |
| **D** Acceptance | Aggregate | rejects if any enforcing gate rejects | — |

Constants: `NAFNET_GATE_THRESHOLDS` in `nafnet-quality-gates.js` (with evidence fields).  
Thresholds were fixed from the full benchmark distribution **before** regression IDs were asserted in tests (no retuning on those examples).

---

## 5. Known catastrophic cases vs gates

| Case | 5.2C observation | Gate outcome in 5.2D |
|---|---|---|
| `real_img0_as_is` | clip ≈98%, raw ±100+ | **Rejected** (`NAFNET_QUALITY_REJECTED`) |
| `real_img13_as_is` | clip ≈96% | **Rejected** |
| `realish_img104_shake` | +9.4 dB PSNR, low clip | **Accepted** |
| `photo_img1_motion` | +3.9 dB PSNR | **Accepted** |

Other 5.2C blow-ups (building/texture Gaussian, etc.) share the same Gate B signature (clip ≫25% and/or maxAbs ≫2.5) and would likewise reject; not all re-run in 5.2D to keep wall-clock bounded.

---

## 6. Real inference timings (this machine, WASM, `numThreads=1`)

| Workload | Inference (approx.) |
|---|---|
| Session create | ~3.2–3.5 s |
| Soft 64×64 | ~270–280 ms |
| 256×256 benchmark crops | ~4.7–4.8 s |

Aligns with Stage 5.2C order of magnitude (~6 s @256² under load).

---

## 7. Memory usage (Node verify processes)

| Point | RSS (approx.) |
|---|---|
| Adapter after session | ~337 MB |
| Worker after INIT | ~316 MB |
| Worker after dispose | ~42 MB |

Model weights (~69 MB) dominate; sessions released / workers terminated reclaim memory.

---

## 8. Cancellation and recovery

| Test | Result |
|---|---|
| Hard cancel mid-request | Promise rejects `CANCELLED`; worker terminated |
| Subsequent deblur | New worker + INIT; success |
| Crash on DEBLUR (`exit 7`) | `WORKER_EXITED`; fresh client recovers |
| Init hang | `WORKER_INIT_FAILED` after timeout |

---

## 9. Regression test results

| Command | Result |
|---|---|
| `npm run test:nafnet:adapter` | 16 passed |
| `npm run test:nafnet:worker` | 12 passed |
| `npm test` | (run in suite) |
| `npm run test:sr` | (run in suite) |
| `npm run test:sr:browser` | (run in suite) |
| `npm run test:nafnet` | (run in suite) |

---

## 10. Remaining limitations

1. **No tiling** — inputs above 384² (hard) / 256² (default) refused.  
2. **Gates ≠ visual quality** — accepted outputs may still look worse; rejected outputs never publish.  
3. **Gate C diagnostic-only** until residual statistics are collected systematically.  
4. **Not in engine/UI** — intentional for 5.2D.  
5. WASM inference remains **non-preemptible** inside a live Worker; cancel = terminate.  
6. Harsh synthetic stress patterns often fail Gate B (consistent with 5.2B extreme ranges).

## Stop

Do not proceed to engine or UI integration automatically.
