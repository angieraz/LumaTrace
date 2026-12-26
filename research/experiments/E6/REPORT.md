# E6 — AI Deblurring (NAFNet) full report

**Date:** 2026-12-18T20:44:43Z  
**Technical audit:** PASS  
**Visual inspection:** complete

## Method

Each input was uploaded in the production UI, processed with **AI Deblurring** (`ai-deblur-nafnet-gopro-w32`), and exported as PNG only when the UI published a result. PSNR and SSIM are versus the matching pristine 1024×1024 crop. The degraded file is the baseline input, not the reference.

NAFNet-GoPro-width32 is a motion-blur model. `__defocus3` is an out-of-domain test. A successful UI run is not successful restoration. A quality-gate rejection (`NAFNET_QUALITY_REJECTED`) produces no output image, so restoration metrics are omitted for those records.

Sample standard deviation uses n−1. Means of restoration scores use accepted outputs only.

## Counts

| Item | Value |
| --- | ---: |
| Expected records | 30 |
| Accepted | 30 |
| Rejected | 0 |
| Failed | 0 |

## Results by group

| Group | n | accepted | rejected | failed | baseline PSNR | restored PSNR | restored SSIM | ΔPSNR | PSNR up | PSNR down | wall ms |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- | --- | ---: | ---: | --- |
| motion15 | 10 | 10 | 0 | 0 | 26.1267 ± 5.7944 (n=10) | 29.4181 ± 5.5750 (n=10) | 0.7839 ± 0.1253 (n=10) | 3.2914 ± 1.7645 (n=10) | 9 | 1 | 123461.7000 ± 3462.3768 (n=10) |
| motion25 | 10 | 10 | 0 | 0 | 24.8863 ± 5.6549 (n=10) | 26.8118 ± 6.2034 (n=10) | 0.6853 ± 0.1665 (n=10) | 1.9255 ± 2.3533 (n=10) | 8 | 2 | 133505.2000 ± 19709.2859 (n=10) |
| defocus3 | 10 | 10 | 0 | 0 | 27.4280 ± 6.3283 (n=10) | 27.5359 ± 6.2455 (n=10) | 0.6928 ± 0.1609 (n=10) | 0.1079 ± 0.3689 (n=10) | 7 | 3 | 121645.7000 ± 6213.8946 (n=10) |
| all | 30 | 30 | 0 | 0 | 26.1470 ± 5.8212 (n=30) | 27.9219 ± 5.9112 (n=30) | 0.7207 ± 0.1536 (n=30) | 1.7749 ± 2.1181 (n=30) | 24 | 6 | 126204.2000 ± 12821.8116 (n=30) |

Defocus rows are reported as measured. They are not a claim that NAFNet restores defocus.

## Per image

| Source | Tag | Status | Baseline PSNR | Restored PSNR | ΔPSNR | Restored SSIM | Wall ms |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Aerial_view_of_a_forest_road_(Unsplash)__motion15.png | motion15 | ok | 22.982815 | 27.9372 | 4.9544 | 0.8156 | 120727 |
| Aerial_view_of_agricultural_fields_in_Punjab,_India__motion15.png | motion15 | ok | 26.359619 | 26.0654 | -0.2942 | 0.5964 | 125537 |
| Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__motion15.png | motion15 | ok | 30.031820 | 33.7801 | 3.7482 | 0.8837 | 129264 |
| CSIRO_ScienceImage_11631_Farmland__motion15.png | motion15 | ok | 24.593331 | 26.9191 | 2.3258 | 0.7044 | 128403 |
| Drone_Forest_(Unsplash)__motion15.png | motion15 | ok | 23.443430 | 28.1631 | 4.7197 | 0.8731 | 121188 |
| Drone_view_of_a_city_(Unsplash)__motion15.png | motion15 | ok | 19.581708 | 21.8402 | 2.2585 | 0.5651 | 119341 |
| Drone_view_of_highway_(Unsplash)__motion15.png | motion15 | ok | 24.550940 | 30.1327 | 5.5818 | 0.8347 | 119713 |
| Highways_roadways_aerial_photography__motion15.png | motion15 | ok | 30.661764 | 33.2225 | 2.5607 | 0.8398 | 123753 |
| Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__motion15.png | motion15 | ok | 38.974650 | 41.4420 | 2.4673 | 0.9493 | 122421 |
| Seattle_Downtown_Aerial,_May_2024__motion15.png | motion15 | ok | 20.086739 | 24.6784 | 4.5916 | 0.7771 | 124270 |
| Aerial_view_of_a_forest_road_(Unsplash)__motion25.png | motion25 | ok | 21.626055 | 24.6537 | 3.0276 | 0.6728 | 104888 |
| Aerial_view_of_agricultural_fields_in_Punjab,_India__motion25.png | motion25 | ok | 25.197957 | 22.1322 | -3.0658 | 0.4537 | 124467 |
| Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__motion25.png | motion25 | ok | 29.148745 | 31.8455 | 2.6967 | 0.8454 | 120414 |
| CSIRO_ScienceImage_11631_Farmland__motion25.png | motion25 | ok | 23.586501 | 25.9003 | 2.3138 | 0.6344 | 123334 |
| Drone_Forest_(Unsplash)__motion25.png | motion25 | ok | 22.443009 | 23.8819 | 1.4389 | 0.7199 | 129538 |
| Drone_view_of_a_city_(Unsplash)__motion25.png | motion25 | ok | 18.810966 | 18.6240 | -0.1870 | 0.3889 | 156858 |
| Drone_view_of_highway_(Unsplash)__motion25.png | motion25 | ok | 22.705768 | 28.3368 | 5.6311 | 0.7813 | 137878 |
| Highways_roadways_aerial_photography__motion25.png | motion25 | ok | 28.909337 | 29.8331 | 0.9238 | 0.7369 | 147307 |
| Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__motion25.png | motion25 | ok | 37.469622 | 40.4945 | 3.0249 | 0.9433 | 170454 |
| Seattle_Downtown_Aerial,_May_2024__motion25.png | motion25 | ok | 18.965070 | 22.4160 | 3.4509 | 0.6766 | 119914 |
| Aerial_view_of_a_forest_road_(Unsplash)__defocus3.png | defocus3 | ok | 25.302365 | 25.6306 | 0.3282 | 0.6967 | 112474 |
| Aerial_view_of_agricultural_fields_in_Punjab,_India__defocus3.png | defocus3 | ok | 28.114956 | 27.7927 | -0.3222 | 0.6800 | 117911 |
| Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__defocus3.png | defocus3 | ok | 31.657285 | 31.0869 | -0.5703 | 0.8210 | 123419 |
| CSIRO_ScienceImage_11631_Farmland__defocus3.png | defocus3 | ok | 24.865834 | 24.8054 | -0.0604 | 0.5590 | 119208 |
| Drone_Forest_(Unsplash)__defocus3.png | defocus3 | ok | 25.314316 | 25.5750 | 0.2606 | 0.7643 | 121713 |
| Drone_view_of_a_city_(Unsplash)__defocus3.png | defocus3 | ok | 19.598934 | 19.6644 | 0.0655 | 0.3634 | 118577 |
| Drone_view_of_highway_(Unsplash)__defocus3.png | defocus3 | ok | 24.648007 | 25.3765 | 0.7285 | 0.6975 | 120229 |
| Highways_roadways_aerial_photography__defocus3.png | defocus3 | ok | 32.336211 | 32.7149 | 0.3787 | 0.7973 | 121840 |
| Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__defocus3.png | defocus3 | ok | 41.335998 | 41.3765 | 0.0405 | 0.9487 | 124603 |
| Seattle_Downtown_Aerial,_May_2024__defocus3.png | defocus3 | ok | 21.105888 | 21.3361 | 0.2302 | 0.6004 | 136483 |

## Timing

Wall time is the browser interval from Apply to completion. Engine duration is `getState().lastDurationMs` when the UI exposed it. `inferenceMs` is not exposed by `getState()`. Progress-derived init and inference intervals are stored when the progress log contained the corresponding labels.

## Visual assessment

Crop origin (384, 384), size 256×256. The strongest quantitative case and the successful-restoration case are the same image. The weakest quantitative case and the accepted-but-worse case are the same image. There was no rejected output, so no rejected crop was made.

| Case | What was visible |
| --- | --- |
| Highway `__motion25` (largest ΔPSNR, +5.63 dB) | Horizontal smear in the input. The accepted output recovers bridge edges and lane lines. Fine structure stays somewhat soft. No halo, ghost, or grid was visible. |
| Punjab fields `__motion25` (most negative ΔPSNR, −3.07 dB) | Horizontal smear remains, and the accepted output adds a regular dark grid plus a pale vertical band. Field detail is not restored. |
| Rejected | None. The gate accepted all 30 runs. |
| Forest road `__defocus3` (inspected separately, ΔPSNR +0.33 dB) | The output stays soft relative to the pristine crop. No grid or ghosting was apparent. |
| Pristine forest-road control (pilot only) | Looks like the input at full-image scale, but PSNR 44.3047 dB shows the pixels changed. |

Findings are in `visual_assessment.json`.

## Limitations

- The model is intended for motion blur. The small defocus ΔPSNR does not establish defocus restoration.
- Quality-gate acceptance is numerical safety. It accepted the Punjab `__motion25` output that is visually worse and farther from the pristine crop.
- The UI does not distinguish gate `warning` from gate `accepted`.
- No run was rejected, so rejected-pixel behaviour was not observed in this matrix.
- Every input is 1024×1024, so these times do not show how duration depends on resolution.
- PSNR and SSIM measure pixel agreement with the pristine crop. They are not a perceptual ranking.
- Higher Tenengrad is not restored detail. On Punjab `__motion25`, Tenengrad and Immerkaer rose while PSNR and SSIM fell.
- Reference-free metrics are comparable here because accepted output size equals input size.

## Problems

None.
