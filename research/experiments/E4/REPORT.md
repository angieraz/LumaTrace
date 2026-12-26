# E4 — Sharpening report (Unsharp Mask)

**Date:** 2026-12-16T21:57:17Z  
**Execution verdict:** PASS  
**Sharpen runs:** 30 ok / 0 failed (expected 30)  
**Baselines:** 10 ok / 0 failed (expected 10; not counted as sharpen runs)

This report separates **execution success** from **research conclusions**. A complete artefact set does not mean Unsharp Mask restored lost detail. Higher Tenengrad can be noise, halos, or ringing rather than structure.

Laplacian Sharpening is **absent** from the production UI and was not run.

## 1. Objective and configurations

Evaluate production Unsharp Mask on Gaussian-softened (`soft1_5`) 1024×1024 crops. Parameters were set on the real UI sliders. Apply used `#apply-method`. Scores are always against the matching pristine crop.

| ID | Method | radius | amount | threshold |
| --- | --- | ---: | ---: | ---: |
| `usm_a1_t2` | Unsharp Mask | 5 | 1 | 2 |
| `usm_a2_t2` | Unsharp Mask | 5 | 2 | 2 |
| `usm_a2_t0` | Unsharp Mask | 5 | 2 | 0 |

Radius 5 is the production default (the proposal did not specify radius). Amount 1 / 2 and threshold 2 / 0 are inside `#unsharp-amount` / `#unsharp-threshold` ranges. Production enhancement code was not changed.

**Not run:** Laplacian Sharpening (not registered). `data-method="sharp"` (Різкість) was not substituted.

## 2. Inputs

- `soft1_5`: 10 mildly Gaussian-softened variants of the 10 pristine crops.

Unprocessed baselines score each degraded PNG against the same pristine crop.

Pilot (one image × 3 configs) is archived under `research/experiments/E4/pilot/` and is not mixed into this matrix.

## 3. Aggregates (sample std, n−1)

n=10 images per configuration.

| config | PSNR | SSIM | ΔPSNR | ΔSSIM | PSNR ↑/↓ | SSIM ↑/↓ | Tenengrad | Immerkaer σ | RMS | p5–p95 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| usm_a1_t2 | 29.1139 ± 6.0484 (n=10) | 0.7643 ± 0.1368 (n=10) | 0.6055 ± 0.4045 (n=10) | 0.0224 ± 0.0176 (n=10) | 9/1 | 9/1 | 3517.9453 ± 2761.0075 (n=10) | 0.5838 ± 0.1896 (n=10) | 0.1610 ± 0.0324 (n=10) | 129.7000 ± 27.5925 (n=10) |
| usm_a2_t2 | 29.7164 ± 5.8681 (n=10) | 0.7848 ± 0.1275 (n=10) | 1.2080 ± 0.7055 (n=10) | 0.0429 ± 0.0308 (n=10) | 9/1 | 9/1 | 4614.9608 ± 3769.0841 (n=10) | 0.8375 ± 0.3163 (n=10) | 0.1631 ± 0.0330 (n=10) | 131.3000 ± 28.1348 (n=10) |
| usm_a2_t0 | 30.0816 ± 5.9371 (n=10) | 0.8091 ± 0.1217 (n=10) | 1.5732 ± 0.7945 (n=10) | 0.0672 ± 0.0365 (n=10) | 9/1 | 9/1 | 4896.0211 ± 3801.4580 (n=10) | 1.0195 ± 0.1431 (n=10) | 0.1640 ± 0.0329 (n=10) | 132.2000 ± 28.5143 (n=10) |

PSNR/SSIM in this table are recomputed from saved PNGs. Deltas are processed − baseline on the same source. **PSNR ↑/↓** is the count of images improved vs worsened vs that baseline.

## 4. Tenengrad and noise

Higher Tenengrad is expected after Unsharp Mask because the method boosts high-frequency contrast. It is **not** proof of restored detail. Watch Immerkaer σ: an increase with Tenengrad is consistent with noise amplification. p5–p95 and clipping describe range stretch / saturation, not quality.

## 5. Per-image exceptions

Processed records with negative ΔPSNR or ΔSSIM vs their own baseline: **3**.

Worst ΔPSNR cases:
- `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__soft1_5.png` / `usm_a2_t0`: ΔPSNR -0.301, ΔSSIM -0.0077
- `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__soft1_5.png` / `usm_a1_t2`: ΔPSNR -0.253, ΔSSIM -0.0037
- `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__soft1_5.png` / `usm_a2_t2`: ΔPSNR -0.128, ΔSSIM -0.0035

### Per-image best PSNR among the three Unsharp configs

| Input | Best config | PSNR | ΔPSNR |
| --- | --- | ---: | ---: |
| `Aerial_view_of_a_forest_road_(Unsplash)__soft1_5.png` | `usm_a2_t0` | 28.5883 | 2.1699 |
| `Aerial_view_of_agricultural_fields_in_Punjab,_India__soft1_5.png` | `usm_a2_t0` | 31.8374 | 2.5146 |
| `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__soft1_5.png` | `usm_a2_t0` | 34.3096 | 1.4868 |
| `CSIRO_ScienceImage_11631_Farmland__soft1_5.png` | `usm_a2_t0` | 26.8865 | 1.1216 |
| `Drone_Forest_(Unsplash)__soft1_5.png` | `usm_a2_t0` | 28.6754 | 2.1308 |
| `Drone_view_of_a_city_(Unsplash)__soft1_5.png` | `usm_a2_t0` | 21.6315 | 1.1527 |
| `Drone_view_of_highway_(Unsplash)__soft1_5.png` | `usm_a2_t0` | 27.7011 | 1.9170 |
| `Highways_roadways_aerial_photography__soft1_5.png` | `usm_a2_t0` | 35.0626 | 1.6456 |
| `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__soft1_5.png` | `usm_a2_t2` | 42.2413 | -0.1281 |
| `Seattle_Downtown_Aerial,_May_2024__soft1_5.png` | `usm_a2_t0` | 24.0557 | 1.8943 |

## 6. Visual artifact assessment

**Status:** inspected (three representative 256×256 crops; grades are qualitative, not a numeric threshold)

Crops at origin (384, 384), 256×256, compared pristine / soft1_5 baseline / three Unsharp configs. None of the Unsharp outputs restored the original grain or leaf microstructure. Stronger amount and threshold=0 raise apparent edge contrast and also raise Immerkaer σ. Grades: None / Moderate / Strong.

Crops: 256×256 at origin (384, 384) on three representative images (forest road, city, agricultural fields). Files under `research/experiments/E4/crops/` (18 files). Grades use None / Moderate / Strong. No invented numerical artifact threshold.

| source | config | grade | notes |
| --- | --- | --- | --- |
| Aerial_view_of_a_forest_road_(Unsplash)__soft1_5.png | usm_a1_t2 | None | Modest edge lift on foliage and the curb. Still soft versus the pristine crop. No obvious bright/dark halo or ringing at this window. |
| Aerial_view_of_a_forest_road_(Unsplash)__soft1_5.png | usm_a2_t2 | Moderate | Stronger leaf-edge contrast and some overshoot on the orange/green boundary. Road surface slightly crunchier. Does not recover original leaf texture. |
| Aerial_view_of_a_forest_road_(Unsplash)__soft1_5.png | usm_a2_t0 | Moderate | Similar overshoot to amount=2/threshold=2 plus more grain in the shadowed road. Curb/foliage edge is harsher. Not strong ringing. |
| Drone_view_of_a_city_(Unsplash)__soft1_5.png | usm_a1_t2 | None | Slight recovery of building and window edges. Window grid remains mushy versus the pristine crop. No clear halo. |
| Drone_view_of_a_city_(Unsplash)__soft1_5.png | usm_a2_t2 | Moderate | Window bars and roof edges overshoot. Local contrast is higher but the original grain pattern is not restored. Flattened roof areas stay comparatively smooth. |
| Drone_view_of_a_city_(Unsplash)__soft1_5.png | usm_a2_t0 | Moderate | Threshold 0 adds weak texture on roof flats (noise amplification) on top of the amount=2 edge overshoot. Still far from the pristine grain. Not classified Strong: no large ringing fringes. |
| Aerial_view_of_agricultural_fields_in_Punjab,_India__soft1_5.png | usm_a1_t2 | None | Mild recovery of field-row and tree silhouette contrast. Uniform green stays smooth. No obvious halo. |
| Aerial_view_of_agricultural_fields_in_Punjab,_India__soft1_5.png | usm_a2_t2 | Moderate | Field texture and tree edges look crunchier. Early halo tendency around trees against the field. |
| Aerial_view_of_agricultural_fields_in_Punjab,_India__soft1_5.png | usm_a2_t0 | Moderate | Strongest crunch on field rows and tree edges, with halo around the canopy and grain in formerly smooth green. Oversharpened relative to a natural appearance; still not Strong ringing. |

## 7. Failures and anomalies

- Failed sharpen records: 0
- Missing pairs: 0
- Extra pairs: 0
- Missing exports: 0
- Restored identical to degraded: 0
- Unexpected PNGs in `restored/`: 0
- Evidence gaps: 0
- Parameter mismatches: 0
- Warnings: none

## 8. Artefacts

- Readiness: `research/experiments/E4/READINESS.md`
- Results: `research/experiments/E4/results.json`, `results.csv`
- Baselines: `research/experiments/E4/baselines.json`, `baselines.csv`, `baselines/`
- Evidence: `research/experiments/E4/evidence.json`
- Exports: `research/experiments/E4/restored/`
- Crops: `research/experiments/E4/crops/`
- Summary: `research/experiments/E4/summary.csv`
- Per-image metrics: `research/experiments/E4/per_image_metrics.csv`
- Pilot: `research/experiments/E4/pilot/`
- Audit: `research/experiments/E4/AUDIT.md`
