# E7 — Performance benchmark readiness

**Date:** 2026-12-19  
**Scope:** Production UI, method limits, timeouts, tiling, dataset, browser automation, and memory measurement on this Windows machine.  
**Timed benchmark:** not started.

---

## Verdict

**PASS WITH WARNINGS**

Every requested method and resolution is accepted by the production UI at the exact uploaded size. No production limit has to be raised, and no input has to be resized to bypass a restriction.

E7 can proceed after this audit, with the warnings below. The timed benchmark was not started.

---

## 1. Machine

| Item | Value |
| --- | --- |
| CPU | AMD Ryzen 7 3700U, 4 cores, 8 logical processors |
| Physical RAM | 14,942,347,264 bytes |
| Free RAM at audit | 2,108,192 KB (about 2.0 GB) |
| OS | Windows 10 |
| Node | v24.21.0 |
| Browser automation | Playwright Chromium, already used by E1–E6 |
| App | current production tree, `package.json` version 0.2.0 |

Free RAM is low. The earlier NAFNet notes recorded free RAM falling toward about 1.7 GB during large WASM jobs on this class of machine. Record free RAM at the start of the benchmark. A later out-of-memory failure must be kept as a failure.

---

## 2. Requested points

A readiness probe uploaded each planned input and selected the method. Apply was not clicked. Evidence: `readiness_probe.json`.

| Method | Input | UI result |
| --- | --- | --- |
| CLAHE | 1024×1024 | uploaded exactly; CLAHE controls visible; Apply enabled |
| CLAHE | 2048×2048 | uploaded exactly; CLAHE controls visible; Apply enabled |
| Bilateral Filter | 1024×1024 | uploaded exactly; Bilateral controls visible; Apply enabled |
| Bilateral Filter | 2048×2048 | uploaded exactly; Bilateral controls visible; Apply enabled |
| AI Upscale ×4 | 256×256 | UI text: 256×256 → 1024×1024; Apply enabled; no size warning |
| AI Upscale ×4 | 512×512 | UI text: 512×512 → 2048×2048; Apply enabled; size warning shown |
| AI Upscale ×4 | 1024×1024 | UI text: 1024×1024 → 4096×4096; Apply enabled; size warning shown |
| NAFNet | 512×512 | UI text: 512×512, size unchanged; Apply enabled |
| NAFNet | 748×748 | UI text: 748×748, size unchanged; Apply enabled |
| NAFNet | 1024×1024 | UI text: 1024×1024, size unchanged; Apply enabled |

No requested point is unsupported. No alternative resolution is proposed.

The 2048 uploads also showed the AI panels' rejection text, because those panels update from the loaded image even when another method is selected. CLAHE and Bilateral still left Apply enabled. The benchmark must select the method under test and must not treat that AI rejection text as a CLAHE or Bilateral failure.

---

## 3. Production limits

### CLAHE

- UI: `data-method="clahe"`, `#clip-limit` default 2, `#tile-grid-size` default 8.
- Implementation: OpenCV.js, `core/methods/clahe.js`.
- No side or pixel cap was found.
- Runs on the main thread after `ensureOpenCv({ timeoutMs: 30000 })`.
- The UI yields 30 ms, then calls `engine.runUiEnhancement` synchronously.
- No method-level processing timeout.

### Bilateral Filter

- UI: `data-method="bilateral-filter"`.
- Defaults: diameter 5, sigmaColor 50, sigmaSpace 50. Diameter range 1–15.
- Implementation: `cv.bilateralFilter`, `core/methods/bilateral-filter.js`.
- No side or pixel cap was found.
- Same OpenCV load path and main-thread execution as CLAHE.
- Cost grows with pixel count and diameter. 2048×2048 at the default diameter is allowed and was not timed in this audit.

### AI Upscale ×4

- UI: `data-method="ai-upscale-x4"`.
- Limits: side ≤ 2048 and pixels ≤ 1,048,576. 1024×1024 is exactly 1 MP and is accepted. The reject test is `pixels > max`.
- Output is exactly ×4. 1024 input produces 4096×4096.
- Tiling: core tile 256, halo 32. A 256×256 input is one tile and matches the untiled path. 512×512 is 4 tiles. 1024×1024 is 16 tiles.
- Estimated working set from `estimateTiledMemory`: 61.00 MiB at 256, 88.82 MiB at 512, 156.67 MiB at 1024. The gate is 384 MiB. All three estimates are under that gate.
- Timeouts: worker init 60 s, whole request 600 s, per tile 120 s.
- Soft warning when input pixels ≥ 256×1024. 512 and 1024 show the warning and still run.

### NAFNet AI Deblurring

- UI: `data-method="ai-deblur-nafnet-gopro-w32"`.
- Limits: side ≤ 1024 and pixels ≤ 1,048,576. Worker protocol uses the same limits.
- No tiling and no automatic resize.
- 512, 748, and 1024 are inside the limits.
- 748 is not a multiple of 16. The adapter pads by 4 pixels, so inference runs at 752×752 and the published output is cropped back to 748×748. The uploaded file must stay 748×748.
- Timeouts: runtime import 30 s, session load 120 s, inference 600 s.
- Quality gate can return `NAFNET_QUALITY_REJECTED` after inference. That is a completed run with no published image. Record it as `rejected` and do not mix it into the successful warm median.
- E6 already ran 1024×1024 NAFNet through this UI on this machine. Wall times were about 105–170 s. That is prior evidence, not an E7 measurement.

Upload accepts PNG, JPEG, and WEBP. `validateImageFile` does not impose a dimension cap. The probe confirmed that 2048×2048 PNG uploads keep that size.

---

## 4. Inputs

`research/data/` contains 1024×1024 crops, 512×512 `__lr2` files, and 256×256 `__lr4` files. It does not contain 748×748 or 2048×2048 files.

E7 inputs were generated under `research/experiments/E7/inputs/` from `Aerial_view_of_a_forest_road_(Unsplash).png`. `research/data/` was not modified.

| File | Size | Preparation |
| --- | --- | --- |
| `forest_road_256.png` | 256×256 | Pillow LANCZOS downscale |
| `forest_road_512.png` | 512×512 | Pillow LANCZOS downscale |
| `forest_road_748.png` | 748×748 | Pillow LANCZOS downscale |
| `forest_road_1024.png` | 1024×1024 | re-encoded copy of the pristine crop |
| `forest_road_2048.png` | 2048×2048 | Pillow LANCZOS upscale of the 1024 crop |

The 2048 input is not a native 4 MP photograph. That is acceptable for a performance comparison if it is stated in the report. It does not bypass a production limit.

Hashes are in `input_manifest.json`.

One scene is used at every size so resolution is the factor that changes. Content can still affect Bilateral Filter and the NAFNet quality gate. The same file is reused for every run of a given size.

---

## 5. Browser automation

The existing Playwright harness can upload, select each method, and read `getState()`. E2, E3, E5, and E6 already applied CLAHE, Bilateral Filter, AI Upscale ×4, and NAFNet through the real UI.

This audit confirmed upload and method selection for every E7 size. It did not click Apply, so 2048 CLAHE, 2048 Bilateral, 512 and 1024 AI Upscale, and 512 and 748 NAFNet have not yet been executed in this experiment.

Selectors:

| Role | Selector |
| --- | --- |
| Upload | `#file-input` |
| CLAHE | `.method[data-method="clahe"]`, `#clip-limit`, `#tile-grid-size` |
| Bilateral | `.method[data-method="bilateral-filter"]`, `#bilateral-diameter`, `#bilateral-sigma-color`, `#bilateral-sigma-space` |
| AI Upscale | `.method[data-method="ai-upscale-x4"]`, `#ai-upscale-progress-text` |
| NAFNet | `.method[data-method="ai-deblur-nafnet-gopro-w32"]`, `#ai-deblur-progress-text` |
| Apply | `#apply-method` |

Do not call the engine or a worker from Node.

---

## 6. Cold start and warm runs

These can be separated.

| Method | Cold signal | Warm condition |
| --- | --- | --- |
| CLAHE, Bilateral | first Apply on a fresh page; OpenCV status `Завантаження OpenCV…` | later Apply on the same page after OpenCV is loaded |
| AI Upscale | progress `ініціалізація моделі`, then tile messages | later Apply after the model is loaded; first progress text may already be a tile message |
| NAFNet | progress `ініціалізація моделі`, then `інференс` | later Apply after the session is loaded |

Protocol: one cold run, then at least 3 warm runs. Report those groups separately.

`getState().lastDurationMs` is available for the AI methods when the result meta contains `durationMs`. In this probe, before any Apply, it was null. E3 left `engine_duration_ms` empty for the OpenCV denoise runs. For CLAHE and Bilateral, treat engine duration as unavailable unless a later run actually exposes a number. Wall clock remains the comparable measure for every method.

If a progress label is not observed, leave the init/inference split empty.

---

## 7. Memory

Peak browser-process memory is **not reliably measurable** with the simple APIs checked here.

| Check | Result |
| --- | --- |
| `performance.memory` | present, but `usedJSHeapSize` was 10,000,000. That is a quantized value, not a usable peak. |
| CDP `Performance.getMetrics` | returned JS heap size only. It does not include WASM or the full browser process. |
| `Get-Process` filtered by `chrome` | returned many processes, including the user's normal Chrome, plus Playwright `headless_shell`. An unfiltered sum would not be the benchmark browser. |

A later runner may sample Working Set for the Playwright process tree only, with a dedicated user-data directory, and must label that sample as a sampled working set. Until that is implemented, peak memory stays empty. Do not invent a value.

The production upscale memory figures in section 3 are estimator outputs, not measured peaks.

---

## 8. Limitations that affect comparison

- Methods do not do the same work. CLAHE and Bilateral keep the input size. AI Upscale multiplies each side by 4. NAFNet keeps the input size and may reject the result.
- Compare a method with itself across resolutions. Do not rank CLAHE against NAFNet by seconds alone.
- 1024 AI Upscale produces a 4096×4096 canvas. That output size is part of the cost.
- NAFNet 748 includes internal padding to 752. Report the uploaded size, and mention the pad.
- Main-thread CLAHE and Bilateral block the page while they run. Wall clock from Apply to completion is still valid. Progress polling during the block will not advance until the call returns.
- Desktop Chrome was already running during the audit. The benchmark browser must be identified by Playwright's own process tree.
- Free RAM was about 2.0 GB at audit time.
- Prior Chapter 4 timings used other inputs and, for E5, a 256→1024 upscale only. They are not E7 results.

---

## 9. What was not done

- No Apply click and no timed run.
- No change to production code, models, limits, gates, or UI.
- No change to E1–E6 results or `research/data/`.
- No `REPORT.md` or timing CSV, because those would imply measurements that do not exist yet.

Plan: [`BENCHMARK_PLAN.md`](BENCHMARK_PLAN.md).

---

## 10. Recommendation

Proceed with E7 on the ten requested points. Keep every input at the requested size. Use the production UI. Separate cold and warm runs. Leave engine duration empty when the UI does not provide it. Leave peak memory empty unless a Playwright-only working-set sample is implemented and labeled as such. Preserve failures, timeouts, and NAFNet rejections.

Do not raise the 1024 NAFNet limit or the 1 MP AI Upscale limit. Neither change is required.
