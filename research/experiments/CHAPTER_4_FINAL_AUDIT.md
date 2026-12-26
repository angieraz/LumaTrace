# Chapter 4 final tables — data validation audit

**Date:** 2026-12-20  
**Scope:** Read-only audit of `research/experiments/CHAPTER_4_TABLES.md` against the Chapter 4 coursework template and the E1–E7 experiment records.  
**Actions taken:** Template extraction from `C:\Users\Angelika\Downloads\Курсова_розділ_4.docx`; independent recalculation of means, sample standard deviations, medians, counts, and units from CSV/JSON; comparison with `REPORT.md`, `AUDIT.md`, and `summary.csv` where those files exist.  
**Actions not taken:** No experiment rerun, no PNG rescoring, no DOCX edit, no change to `CHAPTER_4_TABLES.md`, no change to E1–E7 artefacts, no invented replacement values.

---

## 1. Overall audit verdict

**PASS WITH WARNINGS**

The prepared tables are numerically consistent with the recorded experiment files. Independent recalculation reproduced the published PSNR, SSIM, photometric aggregates, E5 differences, E6 acceptance counts, and E7 cold/warm statistics at the precision used in `CHAPTER_4_TABLES.md`.

The warnings are transfer and completeness warnings, not arithmetic errors:

- Several coursework cells cannot be filled with the metric the template asked for. The tables mark those cells as `Не вимірювалося`, `Не реалізовано`, or `Не виконувалося`. Those markers must be kept.
- E1 and E2 main tables pool `dark30` and `dark50`. The pooled numbers are correct, but they mix two degradation levels.
- E1 photometric values are aggregates of rounded UI transcripts, not a published toolkit summary.
- E5 time is a mean of 10 single UI runs, not a three-repeat warm median.
- E7 cold-start and warm-run times are correctly separated in the prepared table, but the coursework template has one time cell per row. That separation must survive the DOCX transfer.
- Visual figures 4.2–4.8 are not yet assembled for the coursework.

The tables are ready for manual DOCX transfer only if the caveats in sections 4–6 are carried into the document. They are not ready for a blind paste that drops those markers or combines cold and warm times.

---

## 2. Method

Sample standard deviation was recomputed with n−1. E7 warm medians were recomputed from `E7/results.json` using only `run_type=warm`, `status=ok`, and excluding the 8 records with `protocol_valid: false`. Rejected NAFNet runs were kept separate from successful warm medians.

Coursework template columns were read from the DOCX tables 4.2–4.10. The audit did not rescore saved PNGs.

Integrity hashes taken before this report was written:

| Set | Files | SHA-256 |
| --- | ---: | --- |
| `CHAPTER_4_TABLES.md` | 1 | `521ff45a026bffdaf1b2142101c735e854d7dfb95b5b8ff208a8023780c99fbc` |
| E1–E7 `.md` / `.csv` / `.json` | 115 | `4be42600e8a3d4e0272d29432aeeadd963c61f64a68386c5d6a12017bc110a5e` |

---

## 3. Table-by-table verification

### Table 4.2 — Experiment overview

**Template columns:** `Експеримент | Мета | Дані | Метрики`.  
**Prepared table:** same four columns; E1–E7 present; methods placed in `Дані` because the template has no method column. E8 is noted as not performed rather than filled as if it had been run.

| Check | Result |
| --- | --- |
| E1 inputs and methods | Match `E1/results.csv`: 100 `ok` rows; 20 × 5 configs; Auto 18 × brightness +25 and 2 × contrast +25; Balanced resolved 8 / 12 / 8 / 0 |
| E2 inputs and grid | Match `E2/results.csv`: 180 `ok` CLAHE rows; nine `clipLimit` × `tileGridSize` pairs; tags only `dark30` / `dark50` |
| E3 methods | Match `E3/results.csv` and `E3/REPORT.md`: median k=3/k=5, Gaussian 5×5 σ=1, Bilateral 5/50/50 and 9/75/75; 100 denoise + 20 baselines |
| E4 methods | Match `E4/results.csv`: Unsharp only, radius 5, three amount/threshold pairs, 30 `ok`. Laplacian absent in `E4/REPORT.md` |
| E5 inputs | Match `E5/results.csv`: 10 AI + 10 Bicubic, all 256 × 256 → 1024 × 1024 |
| E6 inputs | Match `E6/results.csv`: 30 rows, all `status=ok`, `quality_gate=accepted`; pristine control only in the pilot |
| E7 inputs | Match `E7/input_manifest.json` and `E7/summary.csv`: one forest-road crop at 256 / 512 / 748 / 1024 / 2048 |

**Template discrepancy, already disclosed:** the template E2 data cell says dark copies and low-contrast photographs. The artefacts contain only `dark30` / `dark50`. The prepared table states that correctly.

**Status:** structure matches the template; content matches the actual experiments.

### Table 4.3 — E1 brightness, contrast, saturation

**Template columns:** `Метод | Параметри | RMS-контраст | Діапазон p95−p5 | Кліпінг, %`.  
**Template rows:** original dark input; Brightness +30; Contrast +40; Saturation +30; Balanced; Auto. All six rows are present.

Photometric values were recomputed from the UI transcript fields in `E1/results.csv`. Original-input transcripts are identical across the five config rows of each source. PSNR/SSIM were recomputed from the same CSV and match `E1/summary.csv`.

| Row | RMS recalc | Span recalc | Shadow clip recalc | Table value |
| --- | --- | --- | --- | --- |
| Original dark, n=20 unique | 0.10385 ± 0.02756 | 83.35 ± 23.24 | 2.64 ± 7.95 | matches |
| Brightness +30 | 0.12475 ± 0.03311 | 100.10 ± 27.83 | 2.065 ± 6.569 | matches; table rounds shadow mean to 2.06 |
| Contrast +40 | 0.12640 ± 0.04504 | 96.10 ± 36.57 | 25.48 ± 24.999 | matches |
| Saturation +30 | 0.10350 ± 0.02825 | 83.00 ± 23.98 | 2.64 ± 7.966 | matches |
| Balanced | 0.11990 ± 0.03456 | 96.05 ± 28.99 | 9.225 ± 19.116 | matches; table rounds shadow mean to 9.22 |
| Auto | 0.12215 ± 0.03316 | 98.00 ± 27.74 | 2.615 ± 7.685 | matches; table rounds shadow mean to 2.61 |

Highlight clipping is 0 on all 100 processed rows. Contrast +40 maximum shadow clipping is 84.6 % on `Drone_Forest_(Unsplash)__dark50.png`, matching `E1/AUDIT.md`.

PSNR/SSIM supplement:

| Config | Recalc PSNR | Recalc SSIM | `E1/summary.csv` |
| --- | --- | --- | --- |
| brightness30 | 19.2974 ± 4.9035 | 0.8948 ± 0.0818 | match |
| auto | 18.0293 ± 4.7660 | 0.8739 ± 0.0815 | match |
| saturation30 | 15.6796 ± 3.5134 | 0.7692 ± 0.1351 | match |
| balanced | 15.1516 ± 3.2524 | 0.6735 ± 0.2058 | match |
| contrast40 | 12.5877 ± 2.7824 | 0.4608 ± 0.2221 | match |

`dark30` / `dark50` PSNR split in the prepared table matches a fresh recalculation rounded to two decimals, and matches `E1/AUDIT.md` §8:

| Config | dark30 PSNR | dark50 PSNR |
| --- | --- | --- |
| brightness30 | 23.2171 ± 2.8677 → 23.22 ± 2.87 | 15.3778 ± 2.8973 → 15.38 ± 2.90 |
| auto | 21.0341 ± 4.4131 → 21.03 ± 4.41 | 15.0244 ± 2.9004 → 15.02 ± 2.90 |
| saturation30 | 17.8555 ± 2.7255 → 17.86 ± 2.73 | 13.5036 ± 2.8477 → 13.50 ± 2.85 |
| balanced | 17.5412 ± 1.9199 → 17.54 ± 1.92 | 12.7620 ± 2.4406 → 12.76 ± 2.44 |
| contrast40 | 14.5307 ± 1.6377 → 14.53 ± 1.64 | 10.6446 ± 2.2960 → 10.64 ± 2.30 |

Auto checks from `E1/auto_vs_best.json` and `E1/results.csv`:

- Auto was never the best PSNR config: `auto_is_best_psnr` is false on 20/20 rows.
- Brightness +30 had the highest PSNR on all 20 inputs.
- The two contrast recommendations are Hillerød `dark30` (Auto PSNR 13.791754 vs Brightness +30 19.768416) and city `dark30` (14.201070 vs 20.671609). The prepared text rounds these to 13.79 / 19.77 and 14.20 / 20.67.

**Special-check result:** Auto recommendations and clipping limitations are reported. The main photometric table still pools `dark30` and `dark50`. That pooling is disclosed in the E1 analysis, but the template table itself does not split the two levels.

**Conclusion check:** the E1 analysis treats the methods as tonal corrections, not restoration. That matches `E1/AUDIT.md` §9.

**Status:** numerically verified; pooled presentation is a warning, not a wrong number.

### Table 4.4 — E2 CLAHE

**Template columns:** `clipLimit | tileGridSize | RMS-контраст | Шум | Кліпінг, %`.  
**Template grid:** all nine pairs 2/4/8 × 4/8/16. All nine rows are present.

Each of the nine `config,all` rows in `E2/summary.csv` was recomputed from the 20 corresponding `ok` rows in `E2/results.csv`. RMS, Immerkaer σ, near-black, near-white, PSNR, SSIM, and ΔPSNR match the summary reports at four decimals.

Baseline recomputed from `E2/baselines.csv`, n=20: RMS 0.103890 ± 0.027635; Immerkaer 1.731982 ± 1.391188; near-black 2.638636 ± 7.948894; PSNR 15.727452 ± 3.636072; SSIM 0.809157 ± 0.103177. These match the prepared baseline note after summary rounding.

Best mean PSNR/SSIM remains `clahe_c2_t4`: 20.5754 ± 4.1695 dB and 0.9007 ± 0.0352. Largest mean RMS remains `clahe_c8_t4`: 0.2428. Largest mean Immerkaer remains `clahe_c8_t16`: 7.6492. `clahe_c8_t8` ΔPSNR recomputed as −0.14935, matching the analysis value −0.1493.

`dark30` `clahe_c2_t4` ΔSSIM recomputed as −0.013810 ± 0.034822, matching the reported −0.0138. On `Drone_Forest_(Unsplash)__dark30.png`, all nine CLAHE PSNR values are below the baseline 24.528194; the best is 23.656351.

**Special-check result:** all nine configurations are present. The analysis distinguishes RMS increase from restoration and from PSNR/SSIM. The dataset is correctly described as `dark30` / `dark50`, not as a separate haze or low-contrast set.

**Clipping presentation:** the template asks for one `Кліпінг, %` cell. The experiment recorded near-black and near-white separately. The prepared table keeps both. That is the recorded measurement, not a missing combined percentage.

**Status:** numerically verified.

### Table 4.5 — E3 denoising

**Template columns:** `Шум | Метод | Параметри | Шум (Immerkaer) | PSNR, дБ | SSIM`.  
**Template rows:** Gaussian σ=15 and impulse 2 %, each with baseline, median k=3, median k=5, Gaussian 5×5 σ=1, Bilateral 5/50/50, Bilateral 9/75/75. All 12 rows are present.

Family-wise aggregates were recomputed from `E3/baselines.csv` and `E3/results.csv`. Every Immerkaer, PSNR, and SSIM report in the prepared table matches both the recalculation and `E3/summary.csv` `baseline_by_tag` / `config_by_tag` rows. Pooled n=20 values were not substituted.

Rechecked family leaders:

- Gaussian: Bilateral light PSNR 30.819141 ± 1.317536, SSIM 0.810609 ± 0.048567; 10/10 PSNR improvements.
- Impulse: Median k=3 PSNR 32.275448 ± 6.365278, SSIM 0.871608 ± 0.098281; 10/10 PSNR improvements.
- Impulse Bilateral light: ΔPSNR −0.155069, 0/10 improvements.
- Impulse Bilateral strong: ΔPSNR −0.266569, 1/10 improvements.

**Special-check result:** Gaussian and salt-and-pepper results are separate. The analysis does not name one universal denoiser.

**Status:** numerically verified.

### Table 4.6 — E4 sharpening

**Template columns:** `Метод | Параметри | Різкість (Tenengrad) | Шум | Ореоли`.  
**Template rows:** blurred original; Laplacian 30 / 60 / 100; Unsharp amount 1 / threshold 2; amount 2 / threshold 2; amount 2 / threshold 0.

`E4/results.csv` contains only `usm_a1_t2`, `usm_a2_t2`, and `usm_a2_t0`, all with radius 5. There is no Laplacian row. `E4/REPORT.md` states that Laplacian Sharpening is absent and that `data-method="sharp"` was not substituted. The prepared table marks the three Laplacian rows `Не реалізовано`. That is the correct marker: the method was not implemented, not merely unmeasured.

Unsharp and baseline aggregates recomputed from `E4/baselines.csv` and `E4/results.csv` match `E4/summary.csv`:

| Config | Tenengrad | Immerkaer | PSNR | SSIM | ΔPSNR |
| --- | --- | --- | --- | --- | --- |
| baseline | 2635.4686 ± 1967.0702 | 0.2050 ± 0.0195 | 28.5084 ± 6.3546 | 0.7419 ± 0.1501 | — |
| usm_a1_t2 | 3517.9453 ± 2761.0075 | 0.5838 ± 0.1896 | 29.1139 ± 6.0484 | 0.7643 ± 0.1368 | +0.6055 ± 0.4045 |
| usm_a2_t2 | 4614.9608 ± 3769.0841 | 0.8375 ± 0.3163 | 29.7164 ± 5.8681 | 0.7848 ± 0.1275 | +1.2080 ± 0.7055 |
| usm_a2_t0 | 4896.0211 ± 3801.4580 | 1.0195 ± 0.1431 | 30.0816 ± 5.9371 | 0.8091 ± 0.1217 | +1.5732 ± 0.7945 |

Each Unsharp config improved PSNR on 9/10 images. The only regressions are the three configs on `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__soft1_5.png`.

Halo grades in `E4/visual_assessment.json`: amount 1 = None on 3/3 crops; amount 2 / threshold 2 = Moderate on 3/3; amount 2 / threshold 0 = Moderate on 3/3. The prepared table reports those grades and states that they cover three crops, not a numeric halo metric.

**Special-check result:** Unsharp results are verified. Laplacian is identified as not implemented. The analysis states that higher Tenengrad is not restored detail.

**Status:** numerically verified; halo column is partial by design.

### Table 4.7 — E5 AI Upscale ×4 vs Bicubic ×4

**Template columns:** `Метод | Розмір входу | PSNR, дБ | SSIM | Час, с`.  
**Template rows:** Bicubic and AI at 150 × 150 and 256 × 256.

`E5/results.csv` contains only 256 × 256 inputs and 1024 × 1024 outputs. The 150 × 150 rows are correctly marked `Не виконувалося`.

Recalculation from `E5/results.csv` and `E5/per_image_metrics.csv`:

| Method | PSNR | SSIM | Time |
| --- | --- | --- | --- |
| AI Upscale ×4 | 25.689246 ± 5.554271 | 0.649638 ± 0.153520 | wall 9796.8 ± 507.593 ms |
| Bicubic ×4 | 27.134334 ± 6.364855 | 0.660905 ± 0.174829 | wall empty on all 10 rows |
| AI − Bicubic | −1.445088 ± 1.288293 | −0.011267 ± 0.040808 | — |

These match `E5/summary.csv`, `E5/summary.json`, and the prepared table after the documented rounding. PSNR wins: AI 1 / Bicubic 9. SSIM wins: AI 2 / Bicubic 8. AI is higher on both metrics only for the highway crop; the city crop has higher Bicubic PSNR and higher AI SSIM.

Bicubic time is correctly `Не вимірювалося`. AI time is correctly converted to 9.7968 ± 0.5076 s and labelled as a mean of 10 UI wall times, not an E7 warm median. Two AI rows have `cold_start=true`.

**Special-check result:** Bicubic has the higher mean PSNR and SSIM. The analysis does not claim perceptual superiority.

**Status:** numerically verified for the size that was tested.

### Table 4.8 — E6 NAFNet deblurring

**Template columns:** `Тип розмиття | Ворота A/B/C | Кліп, % | Результат | Візуальна оцінка`.  
**Template rows:** motion 15; motion 25; defocus σ=3; pristine; real-world blur if available.

`E6/results.csv`: 30/30 `ok`, 30/30 `quality_gate=accepted`, 0 rejected, 0 failed. Separate gate A/B/C decisions are not stored in `results.csv` or `evidence.json`. The prepared table marks A/B/C as `Не вимірювалося` and reports the stored overall `accepted` status. That distinguishes a missing gate breakdown from a rejection that never occurred.

Clip aggregates recomputed from accepted-output `near_black_pct` / `near_white_pct` match the table at four decimals:

| Group | near-black | near-white |
| --- | --- | --- |
| motion15 | 0.133705 ± 0.285395 | 0.006180 ± 0.012800 |
| motion25 | 0.117044 ± 0.247783 | 0.003033 ± 0.007569 |
| defocus3 | 0.089092 ± 0.187220 | 0.000086 ± 0.000145 |

PSNR, SSIM, ΔPSNR, and up/down counts recomputed from `E6/results.csv` match `E6/summary.csv` and the prepared supplement: motion15 +3.2914 dB, 9 up / 1 down; motion25 +1.9255 dB, 8 up / 2 down; defocus3 +0.1079 dB, 7 up / 3 down.

PSNR-down cases match the prepared list, including Punjab `motion25` ΔPSNR −3.065753. Visual findings match `E6/visual_assessment.json`: highway `motion25` recovered bridge edges with residual softness; Punjab `motion25` was accepted but worse, with residual smear, a dark grid, and a pale vertical band; forest-road `defocus3` stayed soft.

Pristine control is correctly limited to the pilot row in `E6/pilot/results.csv`: accepted, PSNR 44.304689, SSIM 0.993551, near-black 0.049019, near-white 0.000095. Real-world blur is correctly `Не виконувалося`.

E6 matrix rejections: 0. The prepared text keeps that separate from the later E7 NAFNet rejections at 512 and 748.

**Special-check result:** UI acceptance, quality-gate acceptance, output generation, and visual improvement are distinguished. The accepted-but-worse Punjab case is preserved. Defocus is not described as restored.

**Status:** acceptance and visual exceptions verified; gate A/B/C remains unavailable.

### Table 4.9 — E7 processing time vs image size

**Template columns:** `Метод | Розмір, Мп | Час, с | Пристрій`.  
**Template rows:** CLAHE 1 and 4 MP; Bilateral 1 and 4 MP; AI Upscale first run at 0.25 MP and warm rows at 0.0625 / 0.25 / 1 MP; AI Deblurring first run at 0.25 MP and rows at 0.25 / 0.5625 / 1 MP.

The prepared table keeps the four template columns, uses the actual megapixel values from `E7/summary.csv`, and splits every successful point into a cold row and a warm-median row. That is a necessary expansion of the template, not a change of measured points.

Independent recomputation from `E7/results.json`:

| Point | Cold wall ms | Warm ok ms | Warm median |
| --- | ---: | --- | ---: |
| clahe_1024 | 816 | 137, 145, 167 | 145.0 |
| clahe_2048 | 1027 | 435, 453, 491 | 453.0 |
| bilateral_1024 | 582 | 156, 168, 176 | 168.0 |
| bilateral_2048 | 1076 | 591, 613, 631 | 613.0 |
| upscale_256 | 10534 | 9003, 9894, 9966 | 9894.0 |
| upscale_512 | 49279 | 49398, 71366, 93316 | 71366.0 |
| upscale_1024 | 196790 | 288898, 313539, 371678 | 313539.0 |
| nafnet_1024 | 145858 | 108106, 111037, 164778 | 111037.0 |

These match `E7/summary.csv` and the prepared table after conversion to seconds. NAFNet 512 and 748 have cold status `rejected` and three rejected warm runs; successful warm median is absent. Rejected durations in the separate note match the records: 512 cold 27372 and warm 25511 / 27567 / 28776; 748 cold 33111 and warm 29261 / 26778 / 31825.

Record counts: 72 total; 48 `ok`; 8 `rejected`; 16 `failed`; 8 `resume_warmup`; 8 `protocol_valid: false`. All 16 failures are `page.waitForFunction: Timeout 30000ms exceeded`. Peak memory is empty on every record. CLAHE and Bilateral successful rows have empty `engine_duration_ms`. Parameters match the prepared note: CLAHE clip 2 / tiles 8; Bilateral 5 / 50 / 50.

Device fields match `E7/session.json` and `E7/REPORT.md`: AMD Ryzen 7 3700U, 8 logical CPUs, 14942347264 RAM bytes, Windows 10.0.19045, Playwright Chromium headless. Chromium version is not recorded.

**Special-check result:** cold and warm statistics are separate. Rejected NAFNet times are not entered as successful processing times. Upload-harness failures are not treated as algorithm failures. Peak memory is not estimated.

**Status:** numerically verified; template sizes differ from the measured points and that difference is disclosed.

### Table 4.10 — Overall comparison

**Template columns:** `Проблема | Найкращий метод | Застереження`.  
**Template rows:** underexposure / low contrast; Gaussian noise; impulse noise; blurred edges; low resolution; motion blur. All six rows are present.

Each recommendation traces to the verified E1–E6 leaders and keeps the required limitation:

- Underexposure: CLAHE 2/4 and Brightness +30 are both named, with clipping, noise, and `dark30` SSIM caveats.
- Gaussian noise: Bilateral light, not the lowest Immerkaer method.
- Impulse noise: Median k=3, with the k=5 and Bilateral failures stated.
- Blurred edges: Unsharp amount 2 / threshold 0 on PSNR/SSIM, with the milder amount 1 option and the Laplacian gap.
- Low resolution: Bicubic higher mean PSNR/SSIM, explicitly not a perceptual ranking.
- Motion blur: NAFNet gains on `motion15` and `motion25` are separated from `defocus3`, the accepted-but-worse Punjab output, and the E7 rejections.

**Status:** consistent with the verified experiment results; no universal-best claim.

---

## 4. Incorrect or inconsistent values

No incorrect numerical value was found in the prepared tables after recalculation from the CSV/JSON records.

The following inconsistencies are real, already disclosed in `CHAPTER_4_TABLES.md`, and must not be silently collapsed to one convenient number:

| Item | Prepared value | Other source | Assessment |
| --- | --- | --- | --- |
| E1 Contrast +40 mean shadow clipping | 25.48 % | `E1/AUDIT.md` publishes 25.5 % | Rounding of the same UI series. Recalc mean is 25.48. |
| E1 original RMS vs E2 baseline RMS | 0.10385 from UI transcripts | `E2/summary.csv` toolkit baseline 0.1039 ± 0.0276 | Different measurement sources. Neither value should replace the other. |
| E1 `dark30`/`dark50` PSNR split | two-decimal values | full recalculation has more digits | Matches `E1/AUDIT.md` rounding; not a different result. |
| E5 AI time vs E7 Upscale 256 | E5 mean 9.7968 s on 10 images | E7 warm median 9.894 s on one forest-road input | Different protocols. The prepared notes keep them separate. |
| E6 clip | toolkit near-black / near-white | coursework methodology asks for Compare-table clipping | Different source. UI clip strings were not stored for E6. |
| E7 sizes | 1.0486 / 4.1943 / 0.0655 / 0.2621 / 0.5595 MP | template 1 / 4 / 0.0625 / 0.25 / 0.5625 MP | Actual measured sizes. Template sizes were not substituted. |

---

## 5. Missing information

### Measurements that were never performed

| Item | Why it is absent | Source |
| --- | --- | --- |
| Laplacian sharpening 30 / 60 / 100 | Method not implemented and not run | `E4/REPORT.md`; `E4/results.csv` has only Unsharp configs |
| AI / Bicubic 150 × 150 | Size not tested | `E5/results.csv` sizes are only 256 × 256 |
| E2 dedicated low-contrast or haze set | Only `dark30` / `dark50` were used | `E2/REPORT.md` §2; `E2/results.csv` |
| E6 real-world blur | Not tested | `E6/results.csv` tags are only motion15, motion25, defocus3 |
| E6 full pristine control on 10 images | Only one pilot control | `E6/pilot/results.csv` |
| E8 ORB keypoint counts | Experiment not run | no E8 artefacts under `research/experiments/` |
| E5 visual ranking | No visual protocol | no `E5/visual_assessment.json` |

### Measurements that were planned or requested but not collected

| Item | What exists instead | Required source if it is to be filled later |
| --- | --- | --- |
| E1 toolkit RMS / p95−p5 / clipping aggregates | UI transcripts in `E1/results.csv` | a stored toolkit rescoring of the E1 exports; not performed in this audit |
| E6 gate A/B/C decisions | overall `quality_gate=accepted` | a stored gate object per run; `E6/evidence.json` does not contain it |
| E6 Compare-table clip % | toolkit `near_black_pct` / `near_white_pct` | UI clipping transcripts for the 30 E6 runs |
| E5 Bicubic time | empty `wall_ms` on Bicubic rows | a timed Bicubic run under a stated protocol |
| E4 numeric halo metric and 10-image halo grades | qualitative grades on 3 crops | `E4/visual_assessment.json` covers only those crops |
| E7 peak memory | empty `peak_memory_bytes` | a reliable peak-memory measurement; `E7/session.json` records it as unavailable |
| E7 Chromium version | “Playwright Chromium, headless” | a recorded browser version |
| E7 first-session free RAM | `session.json` free RAM is the resume session | the overwritten first-session value cannot be recovered from the current file |
| E1 `REPORT.md` | `summary.csv` and `AUDIT.md` | the report file does not exist |

---

## 6. Recommended corrections

These are transfer corrections. This audit does not apply them to `CHAPTER_4_TABLES.md` or to the DOCX.

1. **Do not change any verified number.**  
   Source: recalculation from `E1/results.csv`, `E2/results.csv`, `E3/results.csv`, `E3/baselines.csv`, `E4/results.csv`, `E4/baselines.csv`, `E5/results.csv`, `E6/results.csv`, `E7/results.json`.

2. **Keep unavailable markers.** Do not fill Laplacian, 150 × 150, real-world blur, gate A/B/C, Bicubic time, or peak memory with substitutes.  
   Sources: `E4/REPORT.md`; `E5/results.csv`; `E6/results.csv`; `E6/evidence.json`; `E5/summary.json`; `E7/results.csv`; `E7/session.json`.

3. **When transferring Table 4.3, keep the statement that the main photometric rows pool `dark30` and `dark50`.** If the coursework text discusses clipping or Auto by degradation level, add the split from the records rather than leaving only the pooled n=20 row.  
   Source: `E1/results.csv` fields `degradation`, `processed_contrast`, `processed_dynamic_range`, `processed_clipping`, `psnr_db`, `ssim`; `E1/auto_vs_best.json`; `E1/AUDIT.md` §7–§8.

4. **Keep E1 clipping as 25.48 % in the table, and mention the audit’s 25.5 % only as rounding.**  
   Sources: `E1/results.csv` `processed_clipping` for `contrast40`; `E1/AUDIT.md` §7.

5. **Keep Table 4.4 clipping as separate shadow and highlight percentages.** Do not invent a summed clipping figure.  
   Source: `E2/summary.csv` `near_black_report` and `near_white_report`.

6. **Keep Table 4.7 AI time labelled as the E5 mean of 10 wall-clock runs.** Do not present 9.7968 s as a three-repeat median, and do not replace it with the E7 256 px warm median.  
   Sources: `E5/summary.json` `wall_ms_report`; `E5/results.csv` `cold_start`; `E7/summary.csv` `upscale_256`.

7. **Keep Table 4.9 cold and warm rows separate.** Do not collapse them into the template’s single time cell. Do not enter rejected NAFNet durations as successful times.  
   Sources: `E7/summary.csv`; `E7/results.json`; `E7/REPORT.md`.

8. **Keep Table 4.8 gate A/B/C as not measured, and keep the Punjab `motion25` accepted-but-worse finding.** Do not rewrite 30/30 acceptance as 30/30 visual improvement.  
   Sources: `E6/results.csv`; `E6/visual_assessment.json`; `E6/REPORT.md`.

9. **Keep Table 4.6 Laplacian rows as `Не реалізовано`.** Do not substitute `sharp` or Unsharp.  
   Sources: `E4/REPORT.md`; `E4/AUDIT.md`; `E4/results.csv`.

10. **If Table 4.2 keeps the optional E8 row, mark it as not performed.**  
    Source: absence of E8 result files; coursework template note that an unperformed E8 section may be removed.

11. **Insert figures only from existing crops and charts, and do not invent a rejected E6 example.**  
    Sources: `E4/crops/`; `E6/crops/`; `E7/timing_chart.png`; `E6/visual_assessment.json` (`rejected_output.present = false`).

---

## 7. Conclusion check

| Experiment | Overstatement check | Result |
| --- | --- | --- |
| E1 | Tonal change is not described as restoration; Contrast +40 clipping and Auto failures are retained | pass |
| E2 | Higher RMS is not treated as better quality; noise, clipping, and PSNR/SSIM are kept distinct | pass |
| E3 | Gaussian and impulse leaders differ; lower Immerkaer is not treated as automatic quality | pass |
| E4 | Higher Tenengrad is not treated as recovered detail; Laplacian is not simulated | pass |
| E5 | Bicubic higher PSNR/SSIM is reported; no perceptual superiority claim | pass |
| E6 | Gate acceptance is not treated as visual success; defocus restoration is not claimed | pass |
| E7 | Cold and warm times stay separate; high warm variability is not treated as stable scaling | pass |
| E10 / 4.10 | No method is described as universally best | pass |

---

## 8. Final checklist for DOCX transfer

| Check | Status |
| --- | --- |
| Template numbering 4.2–4.10 preserved | yes |
| Template columns preserved | yes |
| Every filled numeric cell traced to a CSV/JSON/report/audit source | yes |
| Means and sample standard deviations recalculated | yes |
| E7 medians recalculated from protocol-valid warm `ok` runs only | yes |
| Units preserved or explicitly converted from ms to s | yes |
| Rejected and failed runs not counted as successful outputs | yes |
| Missing measurements distinguished from experiments never performed | yes |
| Conclusions do not overstate method effectiveness | yes |
| `CHAPTER_4_TABLES.md` left unchanged by this audit | yes |
| E1–E7 artefacts left unchanged by this audit | yes |
| Coursework DOCX left unchanged | yes |
| Tables ready for blind paste into the DOCX | **no** |
| Tables ready for manual transfer if markers, splits, and caveats are kept | **yes, with the warnings above** |

**Transfer decision:** the prepared tables may be used as the source for manual coursework entry. Transfer must keep `Не вимірювалося` / `Не реалізовано` / `Не виконувалося`, the E1/E2 pooling caveat, the E5 mean-versus-median distinction, and the E7 cold/warm split. No numerical correction is required before that transfer.
