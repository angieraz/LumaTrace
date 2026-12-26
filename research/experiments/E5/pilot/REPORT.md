# E5 — AI Upscale ×4 vs Bicubic (pilot)

**Date:** 2026-12-18T17:44:56Z  
**Execution verdict:** PASS  
**Scope:** Pilot (1 image). The other nine `lr4` inputs were not run.

PSNR and SSIM are against the matching pristine 1024×1024 crop. A higher value is not a claim of perceptually better detail. Sharpness and noise are not compared across the 256 and 1024 grids.

## Aggregates

Sample standard deviation uses n−1 and is undefined for n=1.

| Method | PSNR | SSIM | Wall time (ms) |
| --- | --- | --- | --- |
| AI Upscale ×4 | 23.9393 (n=1; sample std undefined) | 0.6223 (n=1; sample std undefined) | 10774.0000 (n=1; sample std undefined) |
| Bicubic ×4 | 24.9016 (n=1; sample std undefined) | 0.6444 (n=1; sample std undefined) | n/a (research CLI, not timed as UI inference) |

## Per image

| Input | AI PSNR | AI SSIM | Bicubic PSNR | Bicubic SSIM |
| --- | ---: | ---: | ---: | ---: |
| `Aerial_view_of_a_forest_road_(Unsplash)__lr4.png` | 23.9393 | 0.6223 | 24.9016 | 0.6444 |

## Timing

AI wall time is the UI apply-to-completion interval. `init_stage_ms` is the observed progress interval from model initialization to the first inference/tile message. `inference_stage_ms` is from that message to the completion message. These are UI progress observations, not internal `initializeMs` counters. A cold start is the first AI run on a fresh page.

## Problems

none

## Artefacts

- `research/experiments/E5/pilot/results.json`
- `research/experiments/E5/pilot/results.csv`
- `research/experiments/E5/pilot/evidence.json`
- `research/experiments/E5/pilot/summary.csv`
- `research/experiments/E5/pilot/per_image_metrics.csv`
- `research/experiments/E5/pilot/restored/`
- `research/experiments/E5/pilot/bicubic/`
- `research/experiments/E5/pilot/AUDIT.md`
