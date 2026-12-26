# E6 — AI Deblurring (NAFNet) pilot report

**Date:** 2026-12-18T19:36:49Z  
**Technical audit:** PASS  
**Visual inspection:** pending

## Method

Each input was uploaded in the production UI, processed with **AI Deblurring** (`ai-deblur-nafnet-gopro-w32`), and exported as PNG only when the UI published a result. PSNR and SSIM are versus the matching pristine 1024×1024 crop. The degraded file is the baseline input, not the reference.

NAFNet-GoPro-width32 is a motion-blur model. `__defocus3` is an out-of-domain test. A successful UI run is not successful restoration. A quality-gate rejection (`NAFNET_QUALITY_REJECTED`) produces no output image, so restoration metrics are omitted for those records.

Sample standard deviation uses n−1. Means of restoration scores use accepted outputs only.

## Counts

| Item | Value |
| --- | ---: |
| Expected records | 4 |
| Accepted | 4 |
| Rejected | 0 |
| Failed | 0 |

## Results by group

| Group | n | accepted | rejected | failed | baseline PSNR | restored PSNR | restored SSIM | ΔPSNR | PSNR up | PSNR down | wall ms |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- | --- | ---: | ---: | --- |
| motion15 | 1 | 1 | 0 | 0 | 22.9828 (n=1; sample std undefined) | 27.9372 (n=1; sample std undefined) | 0.8156 (n=1; sample std undefined) | 4.9544 (n=1; sample std undefined) | 1 | 0 | 120727.0000 (n=1; sample std undefined) |
| motion25 | 1 | 1 | 0 | 0 | 21.6261 (n=1; sample std undefined) | 24.6537 (n=1; sample std undefined) | 0.6728 (n=1; sample std undefined) | 3.0276 (n=1; sample std undefined) | 1 | 0 | 104888.0000 (n=1; sample std undefined) |
| defocus3 | 1 | 1 | 0 | 0 | 25.3024 (n=1; sample std undefined) | 25.6306 (n=1; sample std undefined) | 0.6967 (n=1; sample std undefined) | 0.3282 (n=1; sample std undefined) | 1 | 0 | 112474.0000 (n=1; sample std undefined) |
| pristine | 1 | 1 | 0 | 0 | n/a (n=0) | 44.3047 (n=1; sample std undefined) | 0.9936 (n=1; sample std undefined) | n/a (n=0) | 0 | 0 | 107650.0000 (n=1; sample std undefined) |
| all | 4 | 4 | 0 | 0 | 23.3037 ± 1.8590 (n=3) | 30.6315 ± 9.2188 (n=4) | 0.7947 ± 0.1466 (n=4) | 2.7701 ± 2.3238 (n=3) | 3 | 0 | 111434.7500 ± 6942.8673 (n=4) |

Defocus rows are reported as measured. They are not a claim that NAFNet restores defocus.

## Per image

| Source | Tag | Status | Baseline PSNR | Restored PSNR | ΔPSNR | Restored SSIM | Wall ms |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Aerial_view_of_a_forest_road_(Unsplash)__motion15.png | motion15 | ok | 22.982815 | 27.9372 | 4.9544 | 0.8156 | 120727 |
| Aerial_view_of_a_forest_road_(Unsplash)__motion25.png | motion25 | ok | 21.626055 | 24.6537 | 3.0276 | 0.6728 | 104888 |
| Aerial_view_of_a_forest_road_(Unsplash)__defocus3.png | defocus3 | ok | 25.302365 | 25.6306 | 0.3282 | 0.6967 | 112474 |
| Aerial_view_of_a_forest_road_(Unsplash).png | pristine | ok | inf | 44.3047 | — | 0.9936 | 107650 |

## Timing

Wall time is the browser interval from Apply to completion. Engine duration is `getState().lastDurationMs` when the UI exposed it. `inferenceMs` is not exposed by `getState()`. Progress-derived init and inference intervals are stored when the progress log contained the corresponding labels.

## Visual assessment

Crop origin (384, 384), size 256×256. Files: `crops/successful_restoration__Aerial_view_of_a_forest_road_(Unsplash)__motion15.png`, `crops/strongest_quantitative__Aerial_view_of_a_forest_road_(Unsplash)__motion15.png`, `crops/weakest_quantitative__Aerial_view_of_a_forest_road_(Unsplash)__defocus3.png`.

Inspection status: **pending**. Findings are recorded in `visual_assessment.json` only after the crops are inspected.

## Limitations

- The model is intended for motion blur. Defocus results do not establish defocus restoration.
- Quality-gate acceptance is numerical safety, not visual quality.
- The UI does not distinguish gate `warning` from gate `accepted`.
- Rejected pixels are not exported, so rejected cases have no restoration crop.
- PSNR and SSIM measure pixel agreement with the pristine crop. They are not a perceptual ranking.
- Higher Tenengrad is not restored detail.
- Reference-free metrics are comparable here because accepted output size equals input size.

## Problems

None.
