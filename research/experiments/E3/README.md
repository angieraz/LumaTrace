# E3 — Denoising methods (browser automation)

Playwright operates the **real** LumaTrace UI. It does not call `engine.runMethod` from Node and does not change production enhancement code.

The Stage 1 three-image Median-3 pilot is archived in [`pilot/`](pilot/). This directory holds the **full** 100-run matrix.

## Phase 1 — Readiness (verified)

### Inputs

`research/manifests/degrade_manifest.json`: 10 pristine 1024×1024 references; **10** `__noise_g15` and **10** `__noise_sp2` files, each mapped to the matching untagged crop. All 20 files exist under `research/data/`. Source ≠ reference.

### Production UI (unchanged)

| Method | `data-method` | Controls | Range / default | Experiment values |
| --- | --- | --- | --- | --- |
| Median Filter | `median-blur` | `#median-kernel` | odd 3…7, default 3 | 3, 5 |
| Gaussian Blur | `gaussian-blur` | `#gaussian-kernel`, `#gaussian-sigma` | kernel 3/5/7 default 3; sigma 0…5 step 0.1 default 0.8 | kernel 5, sigma **1** |
| Bilateral Filter | `bilateral-filter` | `#bilateral-diameter`, `#bilateral-sigma-color`, `#bilateral-sigma-space` | d 1…15 default 5; sigmas 1…150 default 50 | 5/50/50 and 9/75/75 |

All five proposed configurations are supported. Apply: select method → set sliders → `#apply-method` → OpenCV `ensureOpenCv` → `engine.runUiEnhancement`. Dev server: `scripts/dev-server.mjs` (`npm start` / harness `startDevServer`). No `npx serve`, no CDN.

### Planned counts

- Denoise runs: 20 inputs × 5 configs = **100**
- Unprocessed baselines: **20**
- Export names: `{sourceStem}__cfg-{configId}.png`
- Record ids: `{sourceStem}::{configId}`

**Blockers:** none.

## Run

```bash
npm run research:e3
```

Resume: `status=ok` plus a PNG in `restored/` is skipped. Failures stay in the CSV and are retried.

## Scoring

`research/experiments/score_pair.py` → toolkit Wang-2004 SSIM and PSNR vs `research/data/{reference_filename}`. Same script reports Peli RMS, Immerkaer σ, and Tenengrad on the scored file.

A lower Immerkaer estimate is **not** treated as automatically better.
