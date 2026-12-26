# E6 — AI Deblurring (NAFNet) readiness

**Date:** 2026-12-18  
**Scope:** Dataset, production NAFNet method, UI selectors, quality gate, and research scoring tools.  
**Execution at the time of this audit:** not started. No E6 runner output existed.

---

## Verdict

**READY to implement the research runner and run the pilot.**

The production method is present. All 30 eligible degraded files exist, are 1024×1024 RGB, and map to the matching pristine crop. 1024×1024 is inside the hard model limit. There is no dataset or UI blocker.

Constraints that shape the experiment:

- NAFNet-GoPro-width32 is documented in the UI as a **motion-blur** model, not a defocus model. `__defocus3` is included as an out-of-domain test. Results on that group are not evidence that the model restores defocus.
- A quality-gate rejection returns `NAFNET_QUALITY_REJECTED` and the UI does not publish or export the rejected pixels. Rejected runs have no restoration PNG and no restoration PSNR/SSIM.
- Passing the gate is numerical safety, not visual restoration.
- One pristine control is supported by the same UI path and is used in the pilot only. The full matrix is the three degradation groups.

---

## 1. Dataset

Source: `research/manifests/degrade_manifest.json` and `research/data/`.

| Check | Result |
| --- | --- |
| `__motion15` | **10** |
| `__motion25` | **10** |
| `__defocus3` | **10** |
| Unique pristine references | **10** |
| Degraded files | present, **1024×1024**, RGB |
| References | present, **1024×1024**, RGB |
| Manifest `output_dimensions` | `{width: 1024, height: 1024}` matches the files |
| Source equals reference | never, for the 30 degraded files |
| Mapping | every `output_filename` → its `reference_filename` |

Motion parameters in the manifest: `motion15` is length 15 px at 0°, `motion25` is length 25 px at 0°. Defocus is radius 3 px. No other degradation tags are used. `__defocus5`, `__soft*`, `__lr*`, noise, and dark files are out of scope.

Scoring reference is the untagged 1024×1024 crop. The degraded file is the input only.

### Pairs

| Tag | Input | Reference |
| --- | --- | --- |
| motion15 | `Aerial_view_of_a_forest_road_(Unsplash)__motion15.png` | `Aerial_view_of_a_forest_road_(Unsplash).png` |
| motion15 | `Aerial_view_of_agricultural_fields_in_Punjab,_India__motion15.png` | `Aerial_view_of_agricultural_fields_in_Punjab,_India.png` |
| motion15 | `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__motion15.png` | `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020).png` |
| motion15 | `CSIRO_ScienceImage_11631_Farmland__motion15.png` | `CSIRO_ScienceImage_11631_Farmland.png` |
| motion15 | `Drone_Forest_(Unsplash)__motion15.png` | `Drone_Forest_(Unsplash).png` |
| motion15 | `Drone_view_of_a_city_(Unsplash)__motion15.png` | `Drone_view_of_a_city_(Unsplash).png` |
| motion15 | `Drone_view_of_highway_(Unsplash)__motion15.png` | `Drone_view_of_highway_(Unsplash).png` |
| motion15 | `Highways_roadways_aerial_photography__motion15.png` | `Highways_roadways_aerial_photography.png` |
| motion15 | `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__motion15.png` | `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k).png` |
| motion15 | `Seattle_Downtown_Aerial,_May_2024__motion15.png` | `Seattle_Downtown_Aerial,_May_2024.png` |
| motion25 | same ten stems with `__motion25` | same ten references |
| defocus3 | same ten stems with `__defocus3` | same ten references |

Pilot inputs (same scene, plus one pristine control):

- `Aerial_view_of_a_forest_road_(Unsplash)__motion15.png`
- `Aerial_view_of_a_forest_road_(Unsplash)__motion25.png`
- `Aerial_view_of_a_forest_road_(Unsplash)__defocus3.png`
- `Aerial_view_of_a_forest_road_(Unsplash).png` (control; reference is itself)

---

## 2. Production NAFNet (verified, unchanged)

| Item | Value |
| --- | --- |
| Button | `button.method[data-method="ai-deblur-nafnet-gopro-w32"]` |
| Label | **AI Deblurring** |
| Model | NAFNet-GoPro-width32 |
| ONNX | `vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx` |
| ONNX bytes | 68 893 222 |
| ONNX SHA-256 (model card / `SHA256SUMS`) | `4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936` |
| Adapter | `core/adapters/nafnet-deblur-adapter.js` |
| Method | `core/methods/nafnet-deblur.js` |
| Worker | `core/workers/nafnet-deblur.worker.js`, `nafnet-worker-core.js`, `nafnet-deblur-client.js` |
| Runtime | ONNX Runtime Web 1.31.1 WASM, worker only |
| Tiling / auto-resize | none |
| Output size | same as input when accepted |
| Hard limit | side ≤ 1024 and pixels ≤ 1024² |
| 1024×1024 inputs | legal; UI warning tier `very-slow` |
| Inference timeout | `DEFAULT_INFERENCE_TIMEOUT_MS = 600000` (10 min) |
| Parameters | none |

UI note (`#ai-deblur-controls`): the model is intended for motion blur, not defocus. Maximum input 1024×1024. Images above 384×384 may take tens of seconds or longer. The 768–1024 warning says about 1–2 minutes or longer.

Documented production benchmark (`docs/research/NAFNET_1024_PRODUCTION_INTEGRATION.md`, Ryzen 7 3700U, ORT Web WASM): about 109 s at 1024². That figure is a prior benchmark, not a measurement of this experiment.

### Selectors

| Role | Selector |
| --- | --- |
| Upload | `#file-input` |
| Method | `.method[data-method="ai-deblur-nafnet-gopro-w32"]` |
| Panel | `#ai-deblur-controls` |
| Size line | `#ai-deblur-size` |
| Warning | `#ai-deblur-warning` |
| Progress | `#ai-deblur-progress`, `#ai-deblur-progress-text`, `#ai-deblur-progress-fill` |
| Cancel | `#cancel-ai-deblur` (do not click) |
| Apply | `#apply-method` |
| Export format | `#export-format` = `image/png` |
| Export name | `#export-name` |
| Download | `#download-btn` |

Apply path: `#apply-method` → `applyFilter` → `applyAiDeblur` → `engine.runUiEnhancementAsync`. The research runner must not call the adapter or worker from Node.

Progress labels: `ініціалізація моделі`, `підготовка зображення`, `інференс`, `готово`. Completion text can be cleared by `hideAiDeblurProgress`, so inference end is also stamped when processing finishes.

`getState()` exposes `lastDurationMs`, `toastText`, `statusMode`, `aiDeblurProgressText`, `aiDeblurControlsVisible`, `aiDeblurSizeText`, `aiDeblurWarningVisible`, `processedWidth`, `processedHeight`, `lastResultOk`, and `hasProcessed`. It does not expose `inferenceMs` or the quality-gate object. Those fields are not added to production for this experiment.

Upload clears `state.processed` and `state.lastResult`, so a later rejection cannot be mistaken for the previous image's success.

### Quality gate

`core/quality/nafnet-quality-gates.js` → `evaluateNafnetQualityGates`.

| Gate | Role |
| --- | --- |
| A numerical integrity | hard reject on invalid or non-finite output |
| B clipping risk | hard reject if clipPct > 25 or maxAbs > 2.5; warning if clipPct > 10 or maxAbs > 1.15 |
| C output integrity | diagnostic only |
| D result acceptance | `rejected` if any hard reject; `warning` if a warning fired; otherwise `accepted` |

`accepted` in the adapter is `decision === 'accepted' || decision === 'warning'`. A warning still publishes the image.

On rejection the adapter returns `NAFNET_QUALITY_REJECTED`, `image: null`, `outputSize: null`. `applyAiDeblur` calls `finishFailure` with a Ukrainian toast that includes `NAFNET_QUALITY_REJECTED`. Rejected pixels are not shown and cannot be exported.

A quality rejection is a completed experimental outcome. It is recorded as `status=rejected` and is not retried on resume. Timeouts and crashes are `status=failed` and may be retried.

`getState()` does not report whether a published result was `accepted` or `warning`. A successful UI export is recorded as quality-gate **accepted** (published). The warning-versus-accepted distinction is not available from the UI.

---

## 3. Existing experiment infrastructure

| Item | Status |
| --- | --- |
| `research/experiments/E6/` | absent before this audit |
| `research/experiments/run-e6.mjs` | absent before this audit |
| `npm run research:e6` | absent before this audit |
| Playwright harness | `research/experiments/browser_harness.mjs` (same as E1–E5) |
| Dev server | `scripts/dev-server.mjs` |
| PSNR/SSIM | `research/lumatrace_research_tools.py` via `research/experiments/score_pair.py` |
| Sample std | `statistics.stdev` (n−1); n=1 std undefined |
| E1–E5 results | present; must remain unchanged |

PSNR is `10 log10(255² / MSE)`. SSIM is Wang 2004, 11×11, σ=1.5, K1=0.01, K2=0.03, L=255, mean of RGB. `score_pair.py` refuses a shape mismatch and does not resize.

Because accepted NAFNet output keeps the input size, reference-free metrics (RMS contrast, Immerkaer σ, Tenengrad, p5–p95, clipping) are comparable between the degraded input and the accepted output. They are not restoration scores. Higher Tenengrad is not restored detail.

---

## 4. Planned protocol

1. Write the isolated runner under `research/experiments/`.
2. Pilot the four inputs above through the real UI.
3. Treat a quality rejection as a valid recorded outcome. Stop the full run only if the harness or UI fails.
4. If the pilot is technically sound, process the remaining 27 degraded images. Import the three pilot degradation records; do not rerun them. Do not add the other nine pristine images.
5. Score every accepted PNG against its matching pristine reference. Do not score missing outputs.
6. Resume skips `ok` records with a PNG and `rejected` records.

Expected wall time, from the prior 1024² benchmark: on the order of 1–2 minutes per image, plus model load. Thirty full-matrix runs are therefore long. The apply timeout in the runner is 660 s, above the 600 s engine timeout.

Application version for E1–E5 is the current production tree (`package.json` version `0.2.0`). Production algorithms, models, quality gates, and UI are not modified.

---

## 5. Blockers

None for starting the pilot.

Known limitations, not blockers:

- Defocus is out of domain for this model.
- Rejected outputs cannot be scored or cropped, because the UI does not export them.
- Engine `inferenceMs` is not exposed by `getState()`.
- UI success does not distinguish gate `warning` from gate `accepted`.
