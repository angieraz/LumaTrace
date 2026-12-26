# E2 — CLAHE evaluation report

**Date:** 2026-12-16T15:43:42Z  
**Execution verdict:** PASS WITH WARNINGS  
**CLAHE runs:** 180 ok / 0 failed (expected 180)  
**Baselines:** 20 ok / 0 failed (expected 20; not counted as CLAHE runs)

This report separates **execution success** from **research conclusions**. A complete artefact set does not mean CLAHE improved fidelity to the pristine crop.

## 1. Objective and grid

Evaluate production CLAHE (`data-method="clahe"`) on existing low-contrast-effect inputs. Parameters were set on `#clip-limit` and `#tile-grid-size`. Apply used `#apply-method`. Exports are PNG. Scores are always against the matching pristine 1024×1024 crop, never against the degraded file.

| Clip Limit | Tile Grid Size | config_id |
| ---: | ---: | --- |
| 2 | 4 | `clahe_c2_t4` |
| 2 | 8 | `clahe_c2_t8` |
| 2 | 16 | `clahe_c2_t16` |
| 4 | 4 | `clahe_c4_t4` |
| 4 | 8 | `clahe_c4_t8` |
| 4 | 16 | `clahe_c4_t16` |
| 8 | 4 | `clahe_c8_t4` |
| 8 | 8 | `clahe_c8_t8` |
| 8 | 16 | `clahe_c8_t16` |

All nine values are inside production ranges (clip 1…40 step 0.5; tiles integer 2…16). Production enhancement code was not changed.

## 2. Inputs

Selected tags: **dark30**, **dark50** (20 files, 10 references).

The manifest has no dedicated low-contrast family. Across all 16 tags, only multiplicative darkening substantially reduces Peli RMS contrast (example forest-road crop: pristine 0.196; dark30 0.137; dark50 0.098). Blur tags drop RMS by ~0.01–0.02 and were not used. dark30/dark50 were chosen **after** that measurement, not because E1 used them.

Unprocessed baselines score each degraded PNG against the same pristine crop.

## 3. Aggregates (sample std, n−1)

Baseline (unprocessed, n=20): PSNR 15.7275 ± 3.6361 (n=20); SSIM 0.8092 ± 0.1032 (n=20); RMS 0.1039 ± 0.0276 (n=20); Immerkaer 1.7320 ± 1.3912 (n=20).

Pooled over both tags (n=20 per config unless noted):

| config | clip | tiles | tag | PSNR | SSIM | RMS | Immerkaer σ | near-black % | near-white % | ΔPSNR | ΔSSIM |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| clahe_c2_t4 | 2 | 4 | all | 20.5754 ± 4.1695 (n=20) | 0.9007 ± 0.0352 (n=20) | 0.1842 ± 0.0492 (n=20) | 3.8496 ± 2.8593 (n=20) | 0.2235 ± 0.3298 (n=20) | 0.0000 ± 0.0000 (n=20) | 4.8479 ± 3.5251 (n=20) | 0.0915 ± 0.1199 (n=20) |
| clahe_c2_t8 | 2 | 8 | all | 20.1068 ± 4.1794 (n=20) | 0.8949 ± 0.0354 (n=20) | 0.1753 ± 0.0473 (n=20) | 3.9416 ± 2.8898 (n=20) | 0.1576 ± 0.2543 (n=20) | 0.0005 ± 0.0021 (n=20) | 4.3794 ± 3.2472 (n=20) | 0.0857 ± 0.1207 (n=20) |
| clahe_c2_t16 | 2 | 16 | all | 19.5464 ± 4.1694 (n=20) | 0.8878 ± 0.0362 (n=20) | 0.1648 ± 0.0448 (n=20) | 4.0596 ± 2.9671 (n=20) | 0.1366 ± 0.2464 (n=20) | 0.0001 ± 0.0006 (n=20) | 3.8189 ± 2.8656 (n=20) | 0.0786 ± 0.1214 (n=20) |
| clahe_c4_t4 | 4 | 4 | all | 18.0722 ± 2.2537 (n=20) | 0.7984 ± 0.0670 (n=20) | 0.2200 ± 0.0522 (n=20) | 5.1197 ± 3.5828 (n=20) | 0.2971 ± 0.2966 (n=20) | 0.1339 ± 0.2820 (n=20) | 2.3447 ± 4.0446 (n=20) | -0.0108 ± 0.1445 (n=20) |
| clahe_c4_t8 | 4 | 8 | all | 17.7703 ± 2.1413 (n=20) | 0.7815 ± 0.0641 (n=20) | 0.2110 ± 0.0519 (n=20) | 5.4619 ± 3.8405 (n=20) | 0.2067 ± 0.2209 (n=20) | 0.0504 ± 0.0978 (n=20) | 2.0429 ± 3.8479 (n=20) | -0.0276 ± 0.1460 (n=20) |
| clahe_c4_t16 | 4 | 16 | all | 17.5063 ± 2.1052 (n=20) | 0.7650 ± 0.0635 (n=20) | 0.1983 ± 0.0515 (n=20) | 5.7930 ± 4.0616 (n=20) | 0.1367 ± 0.1505 (n=20) | 0.0269 ± 0.0520 (n=20) | 1.7788 ± 3.5992 (n=20) | -0.0441 ± 0.1486 (n=20) |
| clahe_c8_t4 | 8 | 4 | all | 15.9901 ± 1.8168 (n=20) | 0.6954 ± 0.1099 (n=20) | 0.2428 ± 0.0465 (n=20) | 6.1404 ± 3.7827 (n=20) | 0.3629 ± 0.3166 (n=20) | 0.4905 ± 0.6075 (n=20) | 0.2626 ± 4.5442 (n=20) | -0.1138 ± 0.1679 (n=20) |
| clahe_c8_t8 | 8 | 8 | all | 15.5781 ± 1.4741 (n=20) | 0.6602 ± 0.0970 (n=20) | 0.2356 ± 0.0474 (n=20) | 6.8643 ± 4.2899 (n=20) | 0.3134 ± 0.2708 (n=20) | 0.3429 ± 0.4131 (n=20) | -0.1493 ± 4.2502 (n=20) | -0.1490 ± 0.1616 (n=20) |
| clahe_c8_t16 | 8 | 16 | all | 15.2770 ± 1.3285 (n=20) | 0.6230 ± 0.0839 (n=20) | 0.2247 ± 0.0511 (n=20) | 7.6492 ± 4.7756 (n=20) | 0.2329 ± 0.1976 (n=20) | 0.2159 ± 0.2715 (n=20) | -0.4504 ± 4.0802 (n=20) | -0.1861 ± 0.1567 (n=20) |

### dark30 (n=10 per config)

| config | clip | tiles | tag | PSNR | SSIM | RMS | Immerkaer σ | near-black % | near-white % | ΔPSNR | ΔSSIM |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| clahe_c2_t4 | 2 | 4 | dark30 | 20.8808 ± 2.4136 (n=10) | 0.8926 ± 0.0326 (n=10) | 0.2010 ± 0.0475 (n=10) | 4.2038 ± 3.2027 (n=10) | 0.2040 ± 0.2881 (n=10) | 0.0000 ± 0.0000 (n=10) | 2.9371 ± 2.4259 (n=10) | -0.0138 ± 0.0348 (n=10) |
| clahe_c2_t8 | 2 | 8 | dark30 | 20.6257 ± 2.3180 (n=10) | 0.8861 ± 0.0321 (n=10) | 0.1914 ± 0.0461 (n=10) | 4.3321 ± 3.2543 (n=10) | 0.1478 ± 0.2240 (n=10) | 0.0009 ± 0.0030 (n=10) | 2.6820 ± 2.1734 (n=10) | -0.0202 ± 0.0345 (n=10) |
| clahe_c2_t16 | 2 | 16 | dark30 | 20.3542 ± 2.3783 (n=10) | 0.8786 ± 0.0319 (n=10) | 0.1804 ± 0.0438 (n=10) | 4.4899 ± 3.3579 (n=10) | 0.1193 ± 0.2072 (n=10) | 0.0003 ± 0.0008 (n=10) | 2.4106 ± 1.9194 (n=10) | -0.0278 ± 0.0340 (n=10) |
| clahe_c4_t4 | 4 | 4 | dark30 | 17.6827 ± 1.6530 (n=10) | 0.7729 ± 0.0737 (n=10) | 0.2312 ± 0.0489 (n=10) | 5.3810 ± 3.8424 (n=10) | 0.3241 ± 0.3099 (n=10) | 0.2553 ± 0.3668 (n=10) | -0.2610 ± 3.4326 (n=10) | -0.1334 ± 0.0754 (n=10) |
| clahe_c4_t8 | 4 | 8 | dark30 | 17.4762 ± 1.3889 (n=10) | 0.7518 ± 0.0669 (n=10) | 0.2225 ± 0.0495 (n=10) | 5.8282 ± 4.2146 (n=10) | 0.2261 ± 0.2331 (n=10) | 0.0971 ± 0.1238 (n=10) | -0.4675 ± 3.2449 (n=10) | -0.1545 ± 0.0678 (n=10) |
| clahe_c4_t16 | 4 | 16 | dark30 | 17.3597 ± 1.2379 (n=10) | 0.7309 ± 0.0627 (n=10) | 0.2105 ± 0.0496 (n=10) | 6.2603 ± 4.5002 (n=10) | 0.1490 ± 0.1644 (n=10) | 0.0516 ± 0.0659 (n=10) | -0.5840 ± 3.1215 (n=10) | -0.1755 ± 0.0626 (n=10) |
| clahe_c8_t4 | 8 | 4 | dark30 | 15.8103 ± 1.9462 (n=10) | 0.6781 ± 0.1223 (n=10) | 0.2492 ± 0.0435 (n=10) | 6.2583 ± 3.9401 (n=10) | 0.3871 ± 0.3342 (n=10) | 0.5344 ± 0.6810 (n=10) | -2.1334 ± 4.2403 (n=10) | -0.2282 ± 0.1283 (n=10) |
| clahe_c8_t8 | 8 | 8 | dark30 | 15.3800 ± 1.4238 (n=10) | 0.6392 ± 0.1058 (n=10) | 0.2421 ± 0.0447 (n=10) | 7.0704 ± 4.4974 (n=10) | 0.3343 ± 0.2909 (n=10) | 0.4531 ± 0.5184 (n=10) | -2.5637 ± 3.8019 (n=10) | -0.2671 ± 0.1121 (n=10) |
| clahe_c8_t16 | 8 | 16 | dark30 | 15.0839 ± 1.2981 (n=10) | 0.5962 ± 0.0868 (n=10) | 0.2322 ± 0.0489 (n=10) | 7.9914 ± 5.0784 (n=10) | 0.2548 ± 0.2181 (n=10) | 0.3090 ± 0.3502 (n=10) | -2.8598 ± 3.6525 (n=10) | -0.3102 ± 0.0927 (n=10) |

### dark50 (n=10 per config)

| config | clip | tiles | tag | PSNR | SSIM | RMS | Immerkaer σ | near-black % | near-white % | ΔPSNR | ΔSSIM |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| clahe_c2_t4 | 2 | 4 | dark50 | 20.2699 ± 5.5379 (n=10) | 0.9088 ± 0.0375 (n=10) | 0.1674 ± 0.0472 (n=10) | 3.4954 ± 2.5930 (n=10) | 0.2430 ± 0.3817 (n=10) | 0.0000 ± 0.0000 (n=10) | 6.7587 ± 3.4979 (n=10) | 0.1969 ± 0.0667 (n=10) |
| clahe_c2_t8 | 2 | 8 | dark50 | 19.5879 ± 5.5592 (n=10) | 0.9036 ± 0.0380 (n=10) | 0.1591 ± 0.0450 (n=10) | 3.5510 ± 2.5885 (n=10) | 0.1674 ± 0.2934 (n=10) | 0.0000 ± 0.0000 (n=10) | 6.0767 ± 3.3369 (n=10) | 0.1917 ± 0.0679 (n=10) |
| clahe_c2_t16 | 2 | 16 | dark50 | 18.7385 ± 5.4399 (n=10) | 0.8970 ± 0.0395 (n=10) | 0.1492 ± 0.0422 (n=10) | 3.6293 ± 2.6265 (n=10) | 0.1539 ± 0.2909 (n=10) | 0.0000 ± 0.0000 (n=10) | 5.2272 ± 3.0404 (n=10) | 0.1850 ± 0.0692 (n=10) |
| clahe_c4_t4 | 4 | 4 | dark50 | 18.4617 ± 2.7665 (n=10) | 0.8238 ± 0.0510 (n=10) | 0.2089 ± 0.0557 (n=10) | 4.8584 ± 3.4906 (n=10) | 0.2700 ± 0.2966 (n=10) | 0.0125 ± 0.0243 (n=10) | 4.9505 ± 2.7683 (n=10) | 0.1119 ± 0.0704 (n=10) |
| clahe_c4_t8 | 4 | 8 | dark50 | 18.0645 ± 2.7492 (n=10) | 0.8113 ± 0.0472 (n=10) | 0.1995 ± 0.0542 (n=10) | 5.0956 ± 3.6163 (n=10) | 0.1872 ± 0.2187 (n=10) | 0.0037 ± 0.0072 (n=10) | 4.5533 ± 2.5930 (n=10) | 0.0993 ± 0.0680 (n=10) |
| clahe_c4_t16 | 4 | 16 | dark50 | 17.6529 ± 2.7885 (n=10) | 0.7992 ± 0.0446 (n=10) | 0.1860 ± 0.0530 (n=10) | 5.3256 ± 3.7535 (n=10) | 0.1244 ± 0.1429 (n=10) | 0.0022 ± 0.0044 (n=10) | 4.1417 ± 2.2800 (n=10) | 0.0872 ± 0.0662 (n=10) |
| clahe_c8_t4 | 8 | 4 | dark50 | 16.1698 ± 1.7631 (n=10) | 0.7126 ± 0.0993 (n=10) | 0.2365 ± 0.0508 (n=10) | 6.0225 ± 3.8278 (n=10) | 0.3386 ± 0.3141 (n=10) | 0.4467 ± 0.5578 (n=10) | 2.6586 ± 3.5855 (n=10) | 0.0007 ± 0.1180 (n=10) |
| clahe_c8_t8 | 8 | 8 | dark50 | 15.7762 ± 1.5725 (n=10) | 0.6812 ± 0.0876 (n=10) | 0.2290 ± 0.0515 (n=10) | 6.6581 ± 4.3046 (n=10) | 0.2926 ± 0.2630 (n=10) | 0.2327 ± 0.2543 (n=10) | 2.2650 ± 3.2752 (n=10) | -0.0308 ± 0.1074 (n=10) |
| clahe_c8_t16 | 8 | 16 | dark50 | 15.4701 ± 1.3992 (n=10) | 0.6499 ± 0.0757 (n=10) | 0.2171 ± 0.0548 (n=10) | 7.3070 ± 4.7008 (n=10) | 0.2109 ± 0.1838 (n=10) | 0.1228 ± 0.1172 (n=10) | 1.9589 ± 2.9841 (n=10) | -0.0621 ± 0.0951 (n=10) |

Means use recomputed PSNR/SSIM from saved PNGs. Deltas are processed − baseline on the same source file.

## 4. Key findings

- Highest mean PSNR among the nine CLAHE settings: **clahe_c2_t4** (20.5754 ± 4.1695 (n=20); ΔPSNR 4.8479 ± 3.5251 (n=20)).
- Highest mean SSIM: **clahe_c2_t4** (0.9007 ± 0.0352 (n=20)).
- Largest mean RMS contrast: **clahe_c8_t4** (0.2428 ± 0.0465 (n=20)). This is not treated as a quality win by itself.
- Largest mean Immerkaer σ: **clahe_c8_t16** (7.6492 ± 4.7756 (n=20)).
- Largest mean near-black clipping: **clahe_c8_t4** (0.3629 ± 0.3166 (n=20)); near-white: **clahe_c8_t4** (0.4905 ± 0.6075 (n=20)).
- CLAHE raised PSNR vs the unprocessed baseline on 134/180 processed records and lowered it on 46/180. SSIM rose on 82/180.
- The setting with the highest RMS contrast (clahe_c8_t4) is not the highest-PSNR setting (clahe_c2_t4). Contrast gain can come with noise/clipping/fidelity loss.

PSNR and SSIM measure fidelity to the pristine crop. They are not a subjective quality score. RMS contrast rising with Immerkaer σ or clipping is a trade-off, not an automatic improvement.

## 5. Per-image best PSNR (among nine CLAHE settings)

| Input | Best config | PSNR | ΔPSNR vs baseline |
| --- | --- | ---: | ---: |
| `Aerial_view_of_a_forest_road_(Unsplash)__dark30.png` | `clahe_c2_t8` | 21.5925 | 4.1274 |
| `Aerial_view_of_a_forest_road_(Unsplash)__dark50.png` | `clahe_c2_t4` | 22.4529 | 9.4148 |
| `Aerial_view_of_agricultural_fields_in_Punjab,_India__dark30.png` | `clahe_c2_t4` | 22.0852 | 2.0736 |
| `Aerial_view_of_agricultural_fields_in_Punjab,_India__dark50.png` | `clahe_c2_t4` | 19.2959 | 3.7181 |
| `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__dark30.png` | `clahe_c2_t8` | 15.7332 | 1.2915 |
| `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__dark50.png` | `clahe_c8_t4` | 13.8451 | 3.8390 |
| `CSIRO_ScienceImage_11631_Farmland__dark30.png` | `clahe_c2_t16` | 21.5477 | 2.0680 |
| `CSIRO_ScienceImage_11631_Farmland__dark50.png` | `clahe_c2_t4` | 25.0960 | 10.0477 |
| `Drone_Forest_(Unsplash)__dark30.png` | `clahe_c2_t4` | 23.6564 | -0.8718 |
| `Drone_Forest_(Unsplash)__dark50.png` | `clahe_c2_t8` | 30.0791 | 9.9803 |
| `Drone_view_of_a_city_(Unsplash)__dark30.png` | `clahe_c2_t4` | 19.8106 | 4.4563 |
| `Drone_view_of_a_city_(Unsplash)__dark50.png` | `clahe_c4_t4` | 18.6838 | 7.7642 |
| `Drone_view_of_highway_(Unsplash)__dark30.png` | `clahe_c2_t4` | 23.9098 | 7.6414 |
| `Drone_view_of_highway_(Unsplash)__dark50.png` | `clahe_c4_t4` | 21.7745 | 9.9397 |
| `Highways_roadways_aerial_photography__dark30.png` | `clahe_c2_t4` | 20.6317 | 4.4016 |
| `Highways_roadways_aerial_photography__dark50.png` | `clahe_c4_t4` | 19.1594 | 7.3642 |
| `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__dark30.png` | `clahe_c2_t4` | 19.1936 | 2.2264 |
| `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__dark50.png` | `clahe_c8_t4` | 15.4814 | 2.9461 |
| `Seattle_Downtown_Aerial,_May_2024__dark30.png` | `clahe_c2_t16` | 22.8799 | 4.1892 |
| `Seattle_Downtown_Aerial,_May_2024__dark50.png` | `clahe_c2_t4` | 24.9763 | 10.7181 |

## 6. Failures and anomalies

- Failed CLAHE records in the final set: 0
- One transient UI error on `Drone_view_of_highway_(Unsplash)__dark50::clahe_c8_t4` (toast `18822520`); resumed successfully on a fresh page load. Not re-run for cosmetics.
- Missing expected pairs: 0
- Missing exports: 0
- Evidence gaps: 0
- Parameter mismatches: 0
- On **dark30**, even the best mean-PSNR setting (`clahe_c2_t4`) has **negative mean ΔSSIM** (−0.0138). PSNR and SSIM disagree on that tag.
- `Drone_Forest_(Unsplash)__dark30`: every CLAHE grid point is below the unprocessed baseline PSNR (best ΔPSNR −0.87).

## 7. Artefacts

- Results: `research/experiments/E2/results.json`, `results.csv`
- Baselines: `research/experiments/E2/baselines.json`, `baselines.csv`
- Evidence: `research/experiments/E2/evidence.json`
- Exports: `research/experiments/E2/restored/`
- Summary: `research/experiments/E2/summary.csv`
- Per-image metrics: `research/experiments/E2/per_image_metrics.csv`
- Audit: `research/experiments/E2/AUDIT.md`
