# E6 — AI Deblurring (NAFNet)

Playwright operates the **real** LumaTrace UI. It does not call the NAFNet adapter or worker from Node and does not change production enhancement code, models, quality gates, or UI.

NAFNet-GoPro-width32 is the production motion-deblurring model. `__defocus3` is an out-of-domain test. A published result is not, by itself, successful restoration. See [`READINESS.md`](READINESS.md).

## Dataset

`research/manifests/degrade_manifest.json`: 10 pristine 1024×1024 references; **10** `__motion15`, **10** `__motion25`, and **10** `__defocus3` files. Each degraded file maps to the matching untagged crop. All files are under `research/data/`. Source ≠ reference.

The full matrix is those 30 degraded images. One pristine control is used in the pilot only.

## Production UI (unchanged)

| Item | Value |
| --- | --- |
| Method | `data-method="ai-deblur-nafnet-gopro-w32"` |
| Panel | `#ai-deblur-controls` |
| Apply | `#apply-method` |
| Export | `#export-format` `image/png`, `#download-btn` |
| Limit | 1024×1024 |
| Quality reject | toast contains `NAFNET_QUALITY_REJECTED`; no PNG is exported |

Dev server: `scripts/dev-server.mjs`.

## Scores

PSNR and SSIM are computed against the matching pristine reference with `research/experiments/score_pair.py`. The degraded file is never the reference. Restoration scores are omitted when the quality gate rejects the output, because no PNG exists.

Reference-free metrics are recorded for accepted outputs because the output size equals the input size. They are not restoration scores.

## Run

```bash
npm run research:e6:pilot
npm run research:e6
```

Resume skips a record whose status is `ok` and whose PNG exists, and skips a `rejected` record. Failed runs are retried. Successful records are not overwritten.

Pilot artefacts stay in [`pilot/`](pilot/). The full run imports the three pilot degradation records and does not rerun them.

## Artefacts

- `results.json`, `results.csv`
- `summary.csv`
- `per_image_metrics.csv`
- `evidence.json`
- `restored/`
- `crops/`
- `REPORT.md`, `AUDIT.md`, `visual_assessment.json`
