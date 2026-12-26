# E3 — Denoising methods report

**Date:** 2026-12-16T16:21:05Z  
**Execution verdict:** PASS  
**Denoise runs:** 100 ok / 0 failed (expected 100)  
**Baselines:** 20 ok / 0 failed (expected 20; not counted as denoise runs)

This report separates **execution success** from **research conclusions**. A complete artefact set does not mean every filter improved fidelity to the pristine crop. A lower Immerkaer estimate is not a quality win by itself.

## 1. Objective and configurations

Evaluate production Median Filter, Gaussian Blur, and Bilateral Filter on paired noisy inputs. Parameters were set on the real UI sliders. Apply used `#apply-method`. Scores are always against the matching pristine 1024×1024 crop.

| ID | Method | UI control | Parameters |
| --- | --- | --- | --- |
| `median_k3` | Median Filter | `#median-kernel` | kernel **3** |
| `median_k5` | Median Filter | `#median-kernel` | kernel **5** |
| `gaussian_5x5` | Gaussian Blur | `#gaussian-kernel`, `#gaussian-sigma` | kernel **5**, sigma **1** |
| `bilateral_light` | Bilateral Filter | diameter / color / space | **5 / 50 / 50** (production defaults) |
| `bilateral_strong` | Bilateral Filter | diameter / color / space | **9 / 75 / 75** |

All values are inside production ranges. Production enhancement code was not changed.

## 2. Inputs

- `noise_g15`: 10 Gaussian-noise variants (σ=15) of the 10 pristine crops.
- `noise_sp2`: 10 salt-and-pepper variants (2% density) of the same crops.

Unprocessed baselines score each degraded PNG against the same pristine crop.

## 3. Aggregates (sample std, n−1)

Pooled over both noise families (n=20 per config):

| config | tag | PSNR | SSIM | ΔPSNR | ΔSSIM | PSNR ↑/↓ | SSIM ↑/↓ | Immerkaer σ | Tenengrad | noise↓ & fid↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| median_k3 | all | 30.2620 ± 5.2427 (n=20) | 0.7934 ± 0.1127 (n=20) | 6.8525 ± 5.9148 (n=20) | 0.1958 ± 0.1743 (n=20) | 19/1 | 18/2 | 1.9961 ± 0.8466 (n=20) | 8363.4960 ± 7435.2058 (n=20) | 2 |
| median_k5 | all | 27.5595 ± 5.5044 (n=20) | 0.6841 ± 0.1535 (n=20) | 4.1500 ± 5.8058 (n=20) | 0.0865 ± 0.2648 (n=20) | 15/5 | 14/6 | 1.0301 ± 0.4691 (n=20) | 4175.3616 ± 3720.4947 (n=20) | 7 |
| gaussian_5x5 | all | 28.5120 ± 3.5424 (n=20) | 0.7643 ± 0.0695 (n=20) | 5.1024 ± 3.6049 (n=20) | 0.1667 ± 0.1892 (n=20) | 17/3 | 16/4 | 0.4558 ± 0.0848 (n=20) | 5672.5282 ± 3939.8002 (n=20) | 5 |
| bilateral_light | all | 26.3345 ± 4.7017 (n=20) | 0.7056 ± 0.1273 (n=20) | 2.9250 ± 3.2909 (n=20) | 0.1081 ± 0.1841 (n=20) | 10/10 | 10/10 | 7.1206 ± 2.8418 (n=20) | 16360.3667 ± 12117.2625 (n=20) | 10 |
| bilateral_strong | all | 26.2589 ± 5.0681 (n=20) | 0.6761 ± 0.1488 (n=20) | 2.8494 ± 3.8082 (n=20) | 0.0786 ± 0.2332 (n=20) | 11/9 | 10/10 | 5.7900 ± 3.2335 (n=20) | 13110.7804 ± 10380.2753 (n=20) | 10 |

### Gaussian noise (`noise_g15`, n=10 per config)

| config | tag | PSNR | SSIM | ΔPSNR | ΔSSIM | PSNR ↑/↓ | SSIM ↑/↓ | Immerkaer σ | Tenengrad | noise↓ & fid↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| median_k3 | noise_g15 | 28.2485 ± 2.9156 (n=10) | 0.7152 ± 0.0595 (n=10) | 3.4345 ± 2.9203 (n=10) | 0.1748 ± 0.1748 (n=10) | 9/1 | 9/1 | 2.2730 ± 0.5451 (n=10) | 8139.9401 ± 7039.3666 (n=10) | 1 |
| median_k5 | noise_g15 | 26.9142 ± 4.6727 (n=10) | 0.6536 ± 0.1403 (n=10) | 2.1002 ± 4.7334 (n=10) | 0.1132 ± 0.2862 (n=10) | 7/3 | 7/3 | 1.0980 ± 0.3358 (n=10) | 3931.8446 ± 3422.0237 (n=10) | 4 |
| gaussian_5x5 | noise_g15 | 29.0362 ± 3.8705 (n=10) | 0.7775 ± 0.0726 (n=10) | 4.2222 ± 3.9021 (n=10) | 0.2371 ± 0.2085 (n=10) | 8/2 | 9/1 | 0.4176 ± 0.0769 (n=10) | 5327.4617 ± 4081.1128 (n=10) | 2 |
| bilateral_light | noise_g15 | 30.8191 ± 1.3175 (n=10) | 0.8106 ± 0.0486 (n=10) | 6.0051 ± 1.3303 (n=10) | 0.2702 ± 0.1119 (n=10) | 10/0 | 10/0 | 4.7019 ± 1.4855 (n=10) | 12150.6459 ± 11704.9802 (n=10) | 0 |
| bilateral_strong | noise_g15 | 30.7794 ± 2.9191 (n=10) | 0.8090 ± 0.0479 (n=10) | 5.9653 ± 3.0007 (n=10) | 0.2686 ± 0.1801 (n=10) | 10/0 | 10/0 | 2.9006 ± 1.4761 (n=10) | 8820.4644 ± 9674.6834 (n=10) | 0 |

### Salt-and-pepper (`noise_sp2`, n=10 per config)

| config | tag | PSNR | SSIM | ΔPSNR | ΔSSIM | PSNR ↑/↓ | SSIM ↑/↓ | Immerkaer σ | Tenengrad | noise↓ & fid↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| median_k3 | noise_sp2 | 32.2754 ± 6.3653 (n=10) | 0.8716 ± 0.0983 (n=10) | 10.2704 ± 6.2743 (n=10) | 0.2169 ± 0.1804 (n=10) | 10/0 | 9/1 | 1.7192 ± 1.0226 (n=10) | 8587.0519 ± 8187.9975 (n=10) | 1 |
| median_k5 | noise_sp2 | 28.2048 ± 6.4191 (n=10) | 0.7146 ± 0.1672 (n=10) | 6.1997 ± 6.2784 (n=10) | 0.0599 ± 0.2541 (n=10) | 8/2 | 7/3 | 0.9623 ± 0.5844 (n=10) | 4418.8787 ± 4168.9501 (n=10) | 3 |
| gaussian_5x5 | noise_sp2 | 27.9877 ± 3.3016 (n=10) | 0.7510 ± 0.0673 (n=10) | 5.9827 ± 3.2382 (n=10) | 0.0963 ± 0.1452 (n=10) | 9/1 | 7/3 | 0.4940 ± 0.0775 (n=10) | 6017.5947 ± 3981.0345 (n=10) | 3 |
| bilateral_light | noise_sp2 | 21.8499 ± 0.4902 (n=10) | 0.6006 ± 0.0858 (n=10) | -0.1551 ± 0.1066 (n=10) | -0.0541 ± 0.0250 (n=10) | 0/10 | 0/10 | 9.5393 ± 1.3572 (n=10) | 20570.0876 ± 11557.7723 (n=10) | 10 |
| bilateral_strong | noise_sp2 | 21.7384 ± 0.5420 (n=10) | 0.5432 ± 0.0721 (n=10) | -0.2666 ± 0.1904 (n=10) | -0.1115 ± 0.0458 (n=10) | 1/9 | 0/10 | 8.6794 ± 1.1583 (n=10) | 17401.0964 ± 9642.0402 (n=10) | 10 |

PSNR/SSIM in these tables are recomputed from saved PNGs. Deltas are processed − baseline on the same source. **PSNR ↑/↓** is the count of images improved vs worsened vs that baseline.

## 4. Comparative questions

1. **Best on Gaussian noise (`noise_g15`):** highest mean PSNR **bilateral_light** (30.8191 ± 1.3175 (n=10); ΔPSNR 6.0051 ± 1.3303 (n=10)). Highest mean SSIM **bilateral_light** (0.8106 ± 0.0486 (n=10)).
2. **Best on salt-and-pepper (`noise_sp2`):** highest mean PSNR **median_k3** (32.2754 ± 6.3653 (n=10); ΔPSNR 10.2704 ± 6.2743 (n=10)). Highest mean SSIM **median_k3** (0.8716 ± 0.0983 (n=10)).
3. **Best PSNR overall (pooled):** **median_k3** (30.2620 ± 5.2427 (n=20)). Pooled ranking is **not** a universal winner — the two noise families disagree.
4. **Best SSIM overall (pooled):** **median_k3** (0.7934 ± 0.1127 (n=20)).
5. **Balance (noise reduction vs detail):** Tenengrad falling with Immerkaer is smoothing, not restoration. Compare ΔImmerkaer (want down) against ΔSSIM/ΔPSNR and ΔTenengrad (large drops mean lost structure). On this set, the family-wise PSNR/SSIM leaders in (1)–(2) are the primary balance evidence; stronger kernels that drop Tenengrad more without a matching PSNR/SSIM gain are oversmoothing.
6. **Images a method degrades:** 34 processed records have negative ΔPSNR or ΔSSIM vs their own baseline. Worst ΔPSNR cases:
   - `Drone_view_of_a_city_(Unsplash)__noise_g15.png` / `median_k5`: ΔPSNR -4.582, ΔSSIM -0.4282
   - `Seattle_Downtown_Aerial,_May_2024__noise_g15.png` / `median_k5`: ΔPSNR -3.538, ΔSSIM -0.1262
   - `Drone_view_of_a_city_(Unsplash)__noise_g15.png` / `gaussian_5x5`: ΔPSNR -2.313, ΔSSIM -0.1777
   - `Drone_view_of_a_city_(Unsplash)__noise_sp2.png` / `median_k5`: ΔPSNR -2.289, ΔSSIM -0.4358
   - `Drone_view_of_a_city_(Unsplash)__noise_g15.png` / `median_k3`: ΔPSNR -1.863, ΔSSIM -0.1875
   - `Seattle_Downtown_Aerial,_May_2024__noise_sp2.png` / `median_k5`: ΔPSNR -0.511, ΔSSIM -0.1436
   - `CSIRO_ScienceImage_11631_Farmland__noise_sp2.png` / `bilateral_strong`: ΔPSNR -0.500, ΔSSIM -0.1811
   - `Drone_view_of_a_city_(Unsplash)__noise_sp2.png` / `bilateral_strong`: ΔPSNR -0.500, ΔSSIM -0.1362

7. **Stronger is not automatically better.** Median 5 vs 3 (pooled PSNR 27.5595 ± 5.5044 (n=20) vs 30.2620 ± 5.2427 (n=20)). On salt-and-pepper, k5 PSNR is lower than k3. On Gaussian, bilateral_strong PSNR is lower than bilateral_light (30.7794 ± 2.9191 (n=10) vs 30.8191 ± 1.3175 (n=10)).
8. **Noise estimate down, fidelity down:** 34 processed records have lower Immerkaer σ than the unprocessed input **and** a drop in PSNR or SSIM. That is expected when a smoother erases both grain and structure. Do not cite a lower noise number as proof of a better picture.

## 5. Per-image best PSNR (among five configs)

| Input | Best config | PSNR | ΔPSNR |
| --- | --- | ---: | ---: |
| `Aerial_view_of_a_forest_road_(Unsplash)__noise_g15.png` | `bilateral_light` | 30.2588 | 5.5396 |
| `Aerial_view_of_a_forest_road_(Unsplash)__noise_sp2.png` | `median_k3` | 30.6524 | 8.5736 |
| `Aerial_view_of_agricultural_fields_in_Punjab,_India__noise_g15.png` | `bilateral_light` | 31.3267 | 6.2662 |
| `Aerial_view_of_agricultural_fields_in_Punjab,_India__noise_sp2.png` | `median_k3` | 34.8281 | 13.2945 |
| `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__noise_g15.png` | `bilateral_strong` | 33.3648 | 8.7403 |
| `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__noise_sp2.png` | `median_k3` | 36.2321 | 13.8844 |
| `CSIRO_ScienceImage_11631_Farmland__noise_g15.png` | `bilateral_light` | 29.6236 | 4.9212 |
| `CSIRO_ScienceImage_11631_Farmland__noise_sp2.png` | `median_k3` | 27.9918 | 5.8393 |
| `Drone_Forest_(Unsplash)__noise_g15.png` | `bilateral_light` | 31.3010 | 5.5845 |
| `Drone_Forest_(Unsplash)__noise_sp2.png` | `median_k3` | 31.1746 | 10.3864 |
| `Drone_view_of_a_city_(Unsplash)__noise_g15.png` | `bilateral_light` | 28.7154 | 4.0722 |
| `Drone_view_of_a_city_(Unsplash)__noise_sp2.png` | `median_k3` | 23.3671 | 1.0517 |
| `Drone_view_of_highway_(Unsplash)__noise_g15.png` | `bilateral_light` | 30.3505 | 5.7163 |
| `Drone_view_of_highway_(Unsplash)__noise_sp2.png` | `median_k3` | 30.3854 | 8.1597 |
| `Highways_roadways_aerial_photography__noise_g15.png` | `gaussian_5x5` | 32.8554 | 8.2068 |
| `Highways_roadways_aerial_photography__noise_sp2.png` | `median_k3` | 36.8570 | 14.4733 |
| `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__noise_g15.png` | `bilateral_strong` | 37.6188 | 13.0075 |
| `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__noise_sp2.png` | `median_k3` | 45.4772 | 23.0426 |
| `Seattle_Downtown_Aerial,_May_2024__noise_g15.png` | `bilateral_light` | 29.7398 | 4.9597 |
| `Seattle_Downtown_Aerial,_May_2024__noise_sp2.png` | `median_k3` | 25.7888 | 3.9988 |

## 6. Failures and anomalies

- Failed denoise records: 0
- Missing pairs: 0
- Extra pairs: 0
- Missing exports: 0
- Unexpected PNGs in `restored/`: 0
- Evidence gaps: 0
- Parameter mismatches: 0
- Warnings: none

Stage 1 three-image median-k3 pilot is archived under `research/experiments/E3/pilot/` and is not part of this 100-run matrix.

## 7. Artefacts

- Results: `research/experiments/E3/results.json`, `results.csv`
- Baselines: `research/experiments/E3/baselines.json`, `baselines.csv`
- Evidence: `research/experiments/E3/evidence.json`
- Exports: `research/experiments/E3/restored/`
- Summary: `research/experiments/E3/summary.csv`
- Per-image metrics: `research/experiments/E3/per_image_metrics.csv`
- Audit: `research/experiments/E3/AUDIT.md`
