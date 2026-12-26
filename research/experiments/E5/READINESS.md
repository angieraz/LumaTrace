# E5 — AI Upscale ×4 vs Bicubic readiness

**Date:** 2026-12-18  
**Scope:** Dataset, research CLI, Playwright harness pattern, and production AI Upscale UI.  
**Execution:** not started. No runner, no `package.json` script, no AI or Bicubic outputs.

---

## Verdict

**READY to implement and run after this audit is accepted.**

There is no dataset or UI blocker. The method exists, has no free parameters, and the ten `lr4` inputs are an exact ×4 of their pristine crops. Full execution is held because this stage was limited to readiness.

What is not ready yet, by design of this stage:

- `research/experiments/run-e5.mjs` does not exist.
- `npm run research:e5` is not registered.
- Browser wall time for this 256→1024 UI path has not been measured here, so a one-image pilot should precede the other nine.

---

## 1. Dataset

Source: `research/manifests/degrade_manifest.json` and `research/data/`.

| Check | Result |
| --- | --- |
| `lr4` rows | **10** |
| Unique pristine references | **10** |
| Low-resolution files | all present, **256×256**, RGB |
| References | all present, **1024×1024**, RGB |
| ×4 relationship | `256×4 = 1024` on both axes for every pair |
| Manifest `output_dimensions` | `{width: 256, height: 256}` matches the files |
| Source equals reference | never |
| Degradation | `resolution`, factor 4, Pillow BICUBIC downscale |

Pairs (alphabetical):

| Input | Reference |
| --- | --- |
| `Aerial_view_of_a_forest_road_(Unsplash)__lr4.png` | `Aerial_view_of_a_forest_road_(Unsplash).png` |
| `Aerial_view_of_agricultural_fields_in_Punjab,_India__lr4.png` | `Aerial_view_of_agricultural_fields_in_Punjab,_India.png` |
| `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__lr4.png` | `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020).png` |
| `CSIRO_ScienceImage_11631_Farmland__lr4.png` | `CSIRO_ScienceImage_11631_Farmland.png` |
| `Drone_Forest_(Unsplash)__lr4.png` | `Drone_Forest_(Unsplash).png` |
| `Drone_view_of_a_city_(Unsplash)__lr4.png` | `Drone_view_of_a_city_(Unsplash).png` |
| `Drone_view_of_highway_(Unsplash)__lr4.png` | `Drone_view_of_highway_(Unsplash).png` |
| `Highways_roadways_aerial_photography__lr4.png` | `Highways_roadways_aerial_photography.png` |
| `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__lr4.png` | `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k).png` |
| `Seattle_Downtown_Aerial,_May_2024__lr4.png` | `Seattle_Downtown_Aerial,_May_2024.png` |

Scoring reference is the untagged 1024×1024 crop. The `lr4` file is the input only.

There is no `__hr` alias in `research/data/`. `--ref-suffix __hr` does not apply. Match by `reference_filename`.

---

## 2. Production AI Upscale (verified, unchanged)

| Item | Value |
| --- | --- |
| Button | `button.method[data-method="ai-upscale-x4"]` |
| Label | **AI Upscale ×4** |
| Panel | `#ai-upscale-controls` (`aiUpscaleControlsVisible`) |
| Size line | `#ai-upscale-size` |
| Warning | `#ai-upscale-warning` (hidden unless input ≥ 0.25 MP or over the limit) |
| Progress | `#ai-upscale-progress`, `#ai-upscale-progress-text`, `#ai-upscale-progress-fill` |
| Cancel | `#cancel-ai-upscale` (do not click) |
| Apply | `#apply-method` → `applyFilter('ai-upscale-x4')` → `engine.runUiEnhancementAsync` |
| Engine id | `ai-upscale-x4` |
| Model | Real-ESRGAN general-x4v3, worker only, scale fixed at **4** |
| Parameters | none. `planUiEnhancementSteps('ai-upscale-x4', {}, {})` → `{ methodId, params: {}, uiMethod }` |
| Limits | side ≤ 2048, pixels ≤ 1 048 576. 256×256 is inside both. No soft warning (threshold is 256×1024 px). |
| Output gate | canvas must be exactly ×4 or the UI rejects it (`finishFailure`) |
| Quality gate | none on this method (unlike NAFNet `NAFNET_QUALITY_REJECTED`) |

256×256 is one core tile (`tileSize` 256). Production tiling adds no halo on a single tile.

### Completion signals

Success is not the Compare quality table. That table compares the uploaded 256×256 input with the 1024×1024 output and is reference-free. Tenengrad and Immerkaer on that pair are different pixel grids and will not be used as E5 metrics.

Wait until all of these are true:

- `processGeneration` increased
- `processing === false`
- `lastResultOk === true` and `hasProcessed === true`
- `processedWidth === 1024` and `processedHeight === 1024`
- `statusMode !== 'error'`
- toast / `#ai-upscale-progress-text` reports completion (`AI Upscale ×4 готово` / stage `complete`)

`getState()` fields already used by E1–E4 cover this: `processGeneration`, `processing`, `lastResultOk`, `hasProcessed`, `processedWidth`, `processedHeight`, `statusMode`, `toastText`, `exportStatus`, `lastDurationMs`, `selectedMethod`, `aiUpscaleControlsVisible`.

Also already exposed, for evidence only: `qualityLooksLikeX4`, `qualityResolutionChanged`, `qualitySharpnessComparable`, `qualityNoiseComparable`. Sharpness and noise comparability are expected to be **no** across the resolution change.

### Timing (init vs inference)

`getState().lastDurationMs` is the whole step (`meta.durationMs`), which includes model init on a cold worker.

Internal split lives on the worker result (`timings.initializeMs`, `timings.inferenceMs`, `sessionLoads`) and is **not** on `getState()`. Do not add a production field to expose it.

The harness can separate the two without a UI change:

- Keep **one page** for all ten images so the worker session stays alive (`ensureInit` is cached after the first success).
- Timestamp DOM changes of `#ai-upscale-progress-text`: stage `initialize` (“ініціалізація моделі”) versus `inference` / tile progress versus `complete`.
- Record wall time around `#apply-method` and `lastDurationMs` separately.
- If a failure reloads the page, mark the next run as a new cold start. Do not treat it as a warm inference.

First-run ORT WASM + ONNX session load is therefore the first image’s initialize stage. Later images on the same page should show a short initialize stage and an inference stage only.

### PNG export

Same path as E1–E4:

1. `button.nav-btn[data-page="export"]`
2. `#export-format` = `image/png`
3. `#export-name` = `{sourceStem}__ai-upscale-x4`
4. `#download-btn` → Playwright download

Export encodes `state.processed` (the ×4 canvas). Confirm the saved PNG is 1024×1024 before scoring.

---

## 3. Bicubic baseline (existing research CLI)

```bash
python research/lumatrace_research_tools.py bicubic --src research/data --out research/experiments/E5/bicubic --scale 4 --tag lr4
```

Pillow `BICUBIC`, same kernel family as the downscale. Writes `{stem}__bicubic.png` at `256×4 = 1024`. The CLI rewrites every match. The E5 runner must skip a file that already exists so a resume does not overwrite a successful Bicubic PNG.

This is not the production UI. Bicubic is the conventional baseline only.

---

## 4. PSNR / SSIM

`research/experiments/score_pair.py` calls `lumatrace_research_tools.psnr_db` and `ssim_index`.

- PSNR: \(10\log_{10}(255^2/\mathrm{MSE})\) on RGB.
- SSIM: Wang 2004, 11×11, σ=1.5, K1=0.01, K2=0.03, L=255, mean of RGB channels.
- Shape mismatch is an error (`incompatible_dimensions`). The tool does not resize.
- Call it twice per image: AI PNG vs pristine, Bicubic PNG vs pristine.
- Do not score against the `lr4` input.

`compare --ref-suffix __hr` is the wrong matcher for this dataset (no `__hr` files).

---

## 5. Existing research commands

Registered today: `research:e1`, `research:e1:pilot`, `research:e2`, `research:e3`, `research:e3:pilot`, `research:e4`, `research:e4:pilot`.

Playwright pattern to reuse from `research/experiments/run-e4.mjs`: `startDevServer`, `#file-input`, method click, `#apply-method`, `processGeneration` wait, PNG download, `score_pair.py`, resume when `status=ok` and the PNG exists, integrity snapshot of E1–E4 and `research/data`.

**Not registered:** `research:e5`.

---

## 6. Planned execution (not started)

After approval:

1. One-image pilot (forest-road `lr4`) through the real UI, plus one Bicubic file. Stop if the PNG is not 1024×1024, the reference mapping is wrong, or the AI output is identical to the Bicubic file or to an upscaled copy of the LR grid in a way that indicates the method did not run. Confirm initialize vs inference stages are both visible on that first run.
2. Full set: 10 AI UI runs + 10 Bicubic files. Same browser page across AI runs.
3. Score both against the pristine 1024×1024 crop.
4. Write `results.json`, `results.csv`, `evidence.json`, `summary.csv`, `per_image_metrics.csv`, `REPORT.md`, `AUDIT.md` under `research/experiments/E5/`.
5. Independent audit: 10 unique inputs, both outputs exist at 1024×1024, mapping, recomputed PSNR/SSIM, E1–E4 and `research/data` unchanged.

### Counts

| Item | Count |
| --- | ---: |
| Inputs | 10 |
| AI Upscale runs | 10 |
| Bicubic files | 10 |
| Pristine references | 10 |

### Planned command

```bash
npm run research:e5:pilot
npm run research:e5
```

These scripts are **not** in `package.json` yet. They will be added only when execution is approved, pointing at `research/experiments/run-e5.mjs`.

### Expected runtime

Not measured on this UI path. Do not treat the following as a prediction:

- Documented Node untiled inference for a **different** 384×384 synthetic image was 26.8 s (`docs/research/SR_TILING_EXPERIMENTS.md`). That is not this browser, not 256×256, and not the production page.
- Production per-tile inference timeout is 120 s (`DEFAULT_TILE_TIMEOUT_MS`). 256×256 is one tile.
- The first UI run also loads ORT WASM and the ONNX session.

A numeric full-matrix estimate will come from the pilot wall clock, not from this audit.

---

## 7. Blockers

| Blocker | Status |
| --- | --- |
| Missing or mis-sized `lr4` / reference pair | none |
| AI Upscale absent or parameterized differently from ×4 | none |
| Input over the 1 MP / 2048 px gate | none |
| PSNR/SSIM toolkit missing or willing to resize | none; mismatch is rejected |
| Bicubic CLI missing | none |
| Execution held until this audit is accepted | **yes** |
| Runner and npm script not written | **yes** (this stage) |
| Unmeasured browser runtime | pilot required before quoting a duration; not a reason to change the method |

E1–E4 results and production code were not modified.
