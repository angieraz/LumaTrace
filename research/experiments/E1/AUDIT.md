# E1 results audit

**Date:** 2026-12-16  
**Scope:** Post-experiment validation of `research/experiments/E1/` against `research/manifests/degrade_manifest.json` and `research/data/`.  
**Actions taken:** Read-only inspection of saved records and PNGs; independent PSNR/SSIM recomputation with `research/lumatrace_research_tools.py` (`psnr_db`, `ssim_index`, `rgb_view`, data range 255).  
**Actions not taken:** No experiment rerun, no UI/browser processing, no writes except this file.

---

## 1. Audit verdict

**PASS WITH WARNINGS**

The 100 recorded runs are complete, uniquely keyed, mapped to the correct pristine references, and numerically reproducible from the saved exports. The published `summary.csv` means and **sample** standard deviations match an independent recalculation.

Warnings are scientific, not missing-data failures:

- Aggregates mix **dark30** and **dark50**; dark50 is substantially harder for every configuration.
- **Auto never had the best PSNR** on any of the 20 inputs. On 2/20 inputs it recommended **contrast** and scored far below Brightness +30.
- **Contrast +40** produces large near-black clipping on several images (UI and auditor-computed). SSIM can fall to ~0.10 while PSNR remains middling — aggregates hide this.
- `engine_duration_ms` is **null on all 100 rows**. Wall-clock `processing_time_ms` (85–125 ms) is recorded; method-internal duration was not published by the production basic-adjust path.
- Higher PSNR/SSIM is **not** a visual-quality score.

E1 may be cited in coursework **if** dark30/dark50 are split, Auto’s two contrast recommendations are reported, and PSNR/SSIM limitations are stated. E2 may begin: the recording pipeline is trustworthy.

---

## 2. Experiment completeness

Expected: 10 references × 2 tags (`dark30`, `dark50`) × 5 configs = **100** runs.

| Item | Expected | Actual |
| --- | ---: | ---: |
| Result records (`results.json`) | 100 | **100** |
| Evidence records | 100 | **100** |
| Restored PNGs | 100 | **100** |
| `auto_vs_best.json` rows | 20 | **20** |
| Configurations | 5 | **5** |
| Rows per configuration | 20 | **20** each |
| Unique degraded inputs | 20 | **20** |
| Unique pristine references | 10 | **10** |
| `dark30` / `dark50` result rows | 50 / 50 | **50 / 50** |
| Duplicate `(source, config)` keys | 0 | **0** |
| Missing source×config pairs vs manifest | 0 | **0** |
| Extra pairs | 0 | **0** |
| `status=ok` | 100 | **100** |
| Failed / incomplete / missing PSNR or SSIM | 0 | **0** |

All 10 reference stems from the degrade manifest are present:

`Aerial_view_of_a_forest_road_(Unsplash)`, `Aerial_view_of_agricultural_fields_in_Punjab,_India`, `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)`, `CSIRO_ScienceImage_11631_Farmland`, `Drone_Forest_(Unsplash)`, `Drone_view_of_a_city_(Unsplash)`, `Drone_view_of_highway_(Unsplash)`, `Highways_roadways_aerial_photography`, `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)`, `Seattle_Downtown_Aerial,_May_2024`.

Every expected `__dark30` / `__dark50` output from the manifest appears exactly five times (once per config).

---

## 3. Reference mapping validation

**Verified: 100 / 100. Incorrect: 0. Uncertain: 0.**

For every result the auditor checked:

1. `source_image` exists in `degrade_manifest.json` `degradations` as `output_filename`.
2. Recorded `reference_image` equals `reference_filename` in that row.
3. Recorded `degradation` equals the manifest `tag` (`dark30` or `dark50`).
4. Filename suffix `__dark30` / `__dark50` matches that tag.
5. Source ≠ reference.
6. Both files exist under `research/data/`.
7. `evidence.scored_against` equals the pristine reference; `evidence.not_scored_against` equals the degraded input.
8. `evidence.psnrSsim.reference_file` matches the same pristine name.
9. Export name is `{source_stem}__cfg-{config_id}.png`.

Independent PSNR of restored vs **pristine** matches the recorded value (below). PSNR of restored vs **degraded** does **not** match the recorded value on any row (`scored_vs_degraded_match` = 0). That is positive evidence that scores were not accidentally taken against the darkened input.

Note: for all 100 exports, PSNR vs the degraded file is *higher* than PSNR vs the pristine crop. That is expected if the method does not invert the darkening; it is not evidence of a mapping error, because the *recorded* number tracks the pristine pair.

---

## 4. Restored image integrity

| Check | Result |
| --- | --- |
| Missing exports | **0** |
| Extra / unexpected PNGs | **0** |
| Unreadable / failed `Image.verify`+`load` | **0** |
| Format | PNG, all 100 |
| PIL mode | **RGBA**, all 100 (production canvas export) |
| Pixel grid | **1024×1024**, all 100 |
| RGB view after dropping alpha | `(1024, 1024, 3)`, matches pristine `rgb_view` |
| File size | all well above empty/truncated |

Photometric comparison uses RGB only (`rgb_view`), same as `score_pair.py`. Alpha is present on exports and ignored for PSNR/SSIM. Pristine references in `research/data/` are the 1024×1024 cropped copies from degrade, not the original camera JPEGs.

---

## 5. Metric validation

Convention (unchanged, from `lumatrace_research_tools.py`):

- PSNR: \(10\log_{10}(255^2 / \mathrm{MSE})\) over all RGB samples; identical images → inf.
- SSIM: Wang et al. 2004, 11×11 Gaussian σ=1.5, K1=0.01, K2=0.03, L=255, mean of per-channel SSIM maps.

**Independently recomputed: 100 / 100 pairs.**

| | Max \|recorded − recomputed\| |
| --- | ---: |
| PSNR (dB) | **4.93×10⁻⁷** |
| SSIM | **5.00×10⁻⁷** |

Recorded values are stored to 6 decimal places. Differences are rounding only. No pair exceeded a 5×10⁻⁶ PSNR or 5×10⁻⁷ SSIM tolerance.

`processing_time_ms` is present on all 100 rows (min 85, max 125, mean 99.5). `engine_duration_ms` is null on all 100 — recorded honestly, not invented. It cannot be recovered from the PNGs.

Compare-page reference-free strings (Tenengrad, Immerkaer, clipping, etc.) were **not** recomputed in the browser. They are treated as UI transcripts. Near-black/near-white fractions were additionally measured on saved RGB (Rec.601 luma, Y≤5 / Y≥250), matching the documented LumaTrace clipping thresholds, as a check of those transcripts — not as a substitute for a UI rerun.

---

## 6. Aggregate statistics

The original experiment uses **sample** standard deviation (**n−1**, `ddof=1`), as in `browser_harness.mjs` `sampleMeanStd` and `summary.csv`. Population std (`ddof=0`) is **lower** and must not be substituted.

Audit table from **recomputed** PSNR/SSIM (sample std). Reported `summary.csv` means/stds agree to the printed precision (max mean drift ~10⁻¹⁰ from 6-decimal stored strings vs full float).

| Configuration | n | PSNR mean | PSNR std (sample) | PSNR std (pop.) | SSIM mean | SSIM std (sample) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| brightness30 | 20 | 19.2974 | 4.9035 | 4.7793 | 0.8948 | 0.0818 |
| auto | 20 | 18.0293 | 4.7660 | 4.6453 | 0.8739 | 0.0815 |
| saturation30 | 20 | 15.6796 | 3.5134 | 3.4244 | 0.7692 | 0.1351 |
| balanced | 20 | 15.1516 | 3.2524 | 3.1701 | 0.6735 | 0.2058 |
| contrast40 | 20 | 12.5877 | 2.7824 | 2.7120 | 0.4608 | 0.2221 |

No correction of the published summary is required. The user-supplied table matches `summary.csv` `*_report` fields.

---

## 7. Outlier analysis

**Brightness +30 had the highest PSNR on all 20 inputs.** Rank by mean PSNR and mean SSIM is identical: brightness30 > auto > saturation30 > balanced > contrast40.

### z ≤ −1.5 PSNR (within-config sample std)

All four such cases are the same image:  
`Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__dark50.png`  
on brightness30, contrast40, saturation30, and balanced (auto is also the worst auto row but z > −1.5). This scene is hard at dark50 for every method; it is not a single-config glitch.

### Contrast +40 and clipping

UI clipping strings and auditor luma on saved RGB agree that contrast+40 drives **near-black (Y≤5)** up, not highlights (near-white **0%** on all 100 restored files).

UI `processed` near-black for contrast40: min 0.0%, max **84.6%**, mean **25.5%** (n=20).

Highest UI near-black after contrast+40:

| Input | UI near-black after | SSIM | PSNR |
| --- | ---: | ---: | ---: |
| `Drone_Forest_(Unsplash)__dark50` | 84.6% | 0.103 | 16.14 |
| `Drone_Forest_(Unsplash)__dark30` | 76.6% | 0.199 | 18.69 |
| `Seattle_Downtown_Aerial,_May_2024__dark50` | 60.1% | 0.222 | 11.23 |
| `Seattle_Downtown_Aerial,_May_2024__dark30` | 41.3% | 0.477 | 14.58 |
| `CSIRO_ScienceImage_11631_Farmland__dark50` | 37.7% | 0.215 | 11.06 |

On `Drone_Forest` dark50, contrast+40 has **higher PSNR than saturation/balanced** but **the lowest SSIM in the whole experiment (0.103)**. Citing only PSNR would mis-rank this case. Balanced also shows elevated near-black (auditor mean ~9.2% vs ~2.1% for brightness30).

Saturation+30 does not restore luminance (resolved params saturation=30, brightness=0). PSNR/SSIM vs a darker-than-reference crop stay mediocre; that is expected, not a logging error.

### Auto

| Auto recommendation | n | Resolved params (from records) |
| --- | ---: | --- |
| brightness | 18 | brightness=**25**, others 0 |
| contrast | 2 | contrast=**25**, others 0 |

Auto **never** applied Brightness +30. Defaults come from `resolveEnhancementParams` when sliders stay at 0.

The two contrast recommendations (method family ≠ best PSNR config):

- `…Hillerød…__dark30` — Auto PSNR 13.79 vs brightness30 **19.77**
- `Drone_view_of_a_city_(Unsplash)__dark30` — Auto PSNR 14.20 vs brightness30 **20.67**

On the matching **dark50** of those two scenes, Auto recommended brightness instead. Auto is **not consistent across degradation level** for those sources.

---

## 8. dark30 vs dark50

Same ranking on both levels. Absolute scores drop on dark50 for every config.

| Config | dark30 PSNR (n=10) | dark50 PSNR (n=10) | Δ mean | dark30 SSIM | dark50 SSIM |
| --- | ---: | ---: | ---: | ---: | ---: |
| brightness30 | 23.22 ± 2.87 | 15.38 ± 2.90 | −7.84 | 0.973 | 0.817 |
| auto | 21.03 ± 4.41 | 15.02 ± 2.90 | −6.01 | 0.948 | 0.800 |
| saturation30 | 17.86 ± 2.73 | 13.50 ± 2.85 | −4.35 | 0.863 | 0.675 |
| balanced | 17.54 ± 1.92 | 12.76 ± 2.44 | −4.78 | 0.790 | 0.557 |
| contrast40 | 14.53 ± 1.64 | 10.64 ± 2.30 | −3.89 | 0.594 | 0.328 |

Auto’s dark30 PSNR std (4.41) is inflated by the two contrast recommendations. On dark50, Auto is close to brightness30 (15.02 vs 15.38) because all ten Auto runs used brightness=25.

A pooled n=20 mean overstates Brightness +30 and Auto relative to a dark50-only reading.

---

## 9. Scientific interpretation

**Supported by this evidence**

- The E1 artefact set is complete and internally consistent.
- PSNR/SSIM in `results.json` / `results.csv` are the toolkit scores of the saved PNGs against the **correct 1024×1024 pristine crops**.
- Under those metrics, **Brightness +30** is the best of the five tested UI settings on every input.
- **Contrast +40** is the worst on mean PSNR and mean SSIM and is associated with shadow clipping on dark aerials.
- Auto usually picks the right *family* (brightness) but a weaker *strength* (+25 vs +30), and sometimes picks contrast on dark30.

**Not supported**

- That Brightness +30 is subjectively the best picture, or that it “corrects” the degradation. None of the methods invert multiplicative darkening; restored files remain closer to the degraded input than to the reference.
- That Auto is “almost as good as the best method” without naming the two contrast failures and the +25 vs +30 gap.
- That n=20 stds describe a single homogeneous condition (dark30 and dark50 differ by several dB).
- Any claim about processing-engine duration (field absent).
- Comparison to methods not in this experiment (CLAHE, denoise, AI).

PSNR/SSIM require a registered reference, ignore task usefulness, and can disagree with each other when clipping destroys structure (forest + contrast). Coursework text should treat them as fidelity-to-crop numbers only.

---

## 10. Recommendations

| Question | Answer |
| --- | --- |
| Cite E1 in coursework? | **Yes**, with dark30/dark50 split, Auto contrast cases, clipping, and metric limits. |
| Need a rerun? | **No** for completeness or PSNR/SSIM correctness. |
| Correct `summary.csv`? | **No** — numbers match sample std of the 100 records. |
| Safe to start E2? | **Yes.** Do not treat E1 Auto as a gold-standard restorer. Keep the same reference-mapping and incremental-record rules. |
| Optional follow-up (not required for validity) | Report per-level tables in the thesis; discuss why contrast+40 clips dark aerials; do not pool dark30/dark50 as one condition. |

**This audit file is the only new artefact.** No experiment files were modified.
