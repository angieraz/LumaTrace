# E5 — AI Upscale ×4 vs Bicubic (full)

**Date:** 2026-12-18T18:23:20Z  
**Execution verdict:** PASS  
**Scope:** All 10 `lr4` inputs. The forest-road pilot was copied in and was not rerun.

## Methodology

Each `lr4` input is a 256×256 Pillow-BICUBIC downsample of a pristine 1024×1024 crop. AI Upscale ×4 was run through the production UI (`data-method="ai-upscale-x4"`, `#apply-method`, PNG export). Bicubic ×4 used the research toolkit's Pillow BICUBIC kernel. Both outputs were scored with `score_pair.py` against the matching pristine crop. The degraded file was never the reference.

Sample standard deviation uses n−1. It is undefined for n=1.

Higher PSNR or SSIM means closer agreement with the pristine pixels. It does not by itself mean the reconstruction looks more natural or restores detail that was lost in the downsample. A method can add plausible texture and still lose on PSNR when those pixels differ from the original.

## Aggregates

| Method | PSNR | SSIM | Wall time (ms) |
| --- | --- | --- | --- |
| AI Upscale ×4 | 25.6892 ± 5.5543 (n=10) | 0.6496 ± 0.1535 (n=10) | 9796.8000 ± 507.5934 (n=10) |
| Bicubic ×4 | 27.1343 ± 6.3649 (n=10) | 0.6609 ± 0.1748 (n=10) | n/a (research CLI, not timed as UI inference) |

Mean difference (AI − Bicubic): PSNR -1.4451 ± 1.2883 (n=10); SSIM -0.0113 ± 0.0408 (n=10).

On the mean, **Bicubic** is higher in PSNR and **Bicubic** is higher in SSIM. That is a result on these 10 crops, not a claim that AI Upscale is universally better or worse.

Per-image wins (strictly greater): PSNR AI 1 / Bicubic 9 / tie 0. SSIM AI 2 / Bicubic 8 / tie 0.

### AI higher PSNR

- `Drone_view_of_highway_(Unsplash)__lr4.png`

### Bicubic higher PSNR

- `Aerial_view_of_a_forest_road_(Unsplash)__lr4.png`
- `Aerial_view_of_agricultural_fields_in_Punjab,_India__lr4.png`
- `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__lr4.png`
- `CSIRO_ScienceImage_11631_Farmland__lr4.png`
- `Drone_Forest_(Unsplash)__lr4.png`
- `Drone_view_of_a_city_(Unsplash)__lr4.png`
- `Highways_roadways_aerial_photography__lr4.png`
- `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__lr4.png`
- `Seattle_Downtown_Aerial,_May_2024__lr4.png`

### AI higher SSIM

- `Drone_view_of_a_city_(Unsplash)__lr4.png`
- `Drone_view_of_highway_(Unsplash)__lr4.png`

### Bicubic higher SSIM

- `Aerial_view_of_a_forest_road_(Unsplash)__lr4.png`
- `Aerial_view_of_agricultural_fields_in_Punjab,_India__lr4.png`
- `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__lr4.png`
- `CSIRO_ScienceImage_11631_Farmland__lr4.png`
- `Drone_Forest_(Unsplash)__lr4.png`
- `Highways_roadways_aerial_photography__lr4.png`
- `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__lr4.png`
- `Seattle_Downtown_Aerial,_May_2024__lr4.png`

## Per image

| Input | AI PSNR | AI SSIM | Bicubic PSNR | Bicubic SSIM | ΔPSNR | ΔSSIM | Higher PSNR | Higher SSIM |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| `Aerial_view_of_a_forest_road_(Unsplash)__lr4.png` | 23.9393 | 0.6223 | 24.9016 | 0.6444 | -0.9624 | -0.0222 | Bicubic | Bicubic |
| `Aerial_view_of_agricultural_fields_in_Punjab,_India__lr4.png` | 25.8810 | 0.5924 | 27.2920 | 0.6556 | -1.4110 | -0.0632 | Bicubic | Bicubic |
| `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__lr4.png` | 30.4312 | 0.8076 | 31.5404 | 0.8240 | -1.1092 | -0.0164 | Bicubic | Bicubic |
| `CSIRO_ScienceImage_11631_Farmland__lr4.png` | 24.3380 | 0.5224 | 24.8300 | 0.5308 | -0.4921 | -0.0085 | Bicubic | Bicubic |
| `Drone_Forest_(Unsplash)__lr4.png` | 23.4274 | 0.7091 | 24.9697 | 0.7347 | -1.5422 | -0.0257 | Bicubic | Bicubic |
| `Drone_view_of_a_city_(Unsplash)__lr4.png` | 19.2613 | 0.3943 | 19.5275 | 0.3220 | -0.2661 | +0.0723 | Bicubic | AI |
| `Drone_view_of_highway_(Unsplash)__lr4.png` | 24.3438 | 0.6730 | 24.3383 | 0.6374 | +0.0055 | +0.0356 | AI | AI |
| `Highways_roadways_aerial_photography__lr4.png` | 28.0680 | 0.7146 | 32.2881 | 0.7780 | -4.2201 | -0.0634 | Bicubic | Bicubic |
| `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__lr4.png` | 38.0716 | 0.9309 | 41.0908 | 0.9458 | -3.0192 | -0.0149 | Bicubic | Bicubic |
| `Seattle_Downtown_Aerial,_May_2024__lr4.png` | 19.1308 | 0.5299 | 20.5649 | 0.5364 | -1.4341 | -0.0064 | Bicubic | Bicubic |

Δ is AI minus Bicubic.

## Timing

AI wall time is the UI interval from clicking Apply until processing finishes. `init_stage_ms` is the observed progress interval from the model-initialization label to the first tile message. `inference_stage_ms` is from that tile message to processing-done when that timestamp was captured. Missing inference times are left blank. They are not filled in after the fact. The forest-road pilot stored initialization only; its completion label was cleared before the poll, so its `inference_stage_ms` stays empty. A cold start is the first AI run on a fresh page. Skipping the already finished pilot does not count as a warm start.

Sharpness and noise were not compared. The UI marks them not comparable when the output grid changes.

## Limitations

- Ten aerial crops and one degradation (bicubic ×4 downscale). This does not cover other blur, noise, or scale factors.
- PSNR and SSIM score pixel agreement with the pristine crop. They can penalize texture that looks plausible but does not match the original pixels.
- The production model is Real-ESRGAN general-x4v3 in the browser worker, one 256 px tile per input. Timings are for that path, not a GPU server.
- Bicubic time was not measured. Only AI wall time, and the observed init/inference split when the progress log provided it.
- No viewer study was run, so the report does not rank realism.

## Problems

none

## Artefacts

- `research/experiments/E5/results.json`
- `research/experiments/E5/results.csv`
- `research/experiments/E5/evidence.json`
- `research/experiments/E5/summary.csv`
- `research/experiments/E5/per_image_metrics.csv`
- `research/experiments/E5/restored/`
- `research/experiments/E5/bicubic/`
- `research/experiments/E5/AUDIT.md`
- Pilot originals remain in `research/experiments/E5/pilot/`
