# E4 — Sharpening (Unsharp Mask)

Playwright operates the **real** LumaTrace UI. It does not call `engine.runMethod` from Node and does not change production enhancement code.

Laplacian Sharpening is **not** in the production UI. It is not implemented or simulated. See [`READINESS.md`](READINESS.md).

## Dataset

`research/manifests/degrade_manifest.json`: 10 pristine 1024×1024 references; **10** `__soft1_5` files, each mapped to the matching untagged crop. All files exist under `research/data/`. Source ≠ reference.

## Production UI (unchanged)

| Method | `data-method` | Controls | Range / default | Experiment values |
| --- | --- | --- | --- | --- |
| Unsharp Mask | `unsharp-mask` | `#unsharp-radius`, `#unsharp-amount`, `#unsharp-threshold` | radius odd 3…9 default 5; amount 0.1…3 step 0.1 default 1; threshold 0…32 step 1 default 2 | radius **5** (held default); amount **1** and **2**; threshold **2** and **0** |

Laplacian Sharpening: **absent**. `data-method="sharp"` (Різкість) is a different basic-adjust path and is not used.

Apply: select method → set sliders → `#apply-method` → OpenCV `ensureOpenCv` → `engine.runUiEnhancement`. Dev server: `scripts/dev-server.mjs`.

## Configurations

| ID | amount | threshold | radius |
| --- | ---: | ---: | ---: |
| `usm_a1_t2` | 1 | 2 | 5 |
| `usm_a2_t2` | 2 | 2 | 5 |
| `usm_a2_t0` | 2 | 0 | 5 |

## Counts

- UI runs: 10 inputs × 3 configs = **30**
- Unprocessed baselines: **10**
- Export names: `{sourceStem}__cfg-{configId}.png`
- Record ids: `{sourceStem}::{configId}`

Pilot (one image × 3 configs) is archived in [`pilot/`](pilot/).

## Run

```bash
npm run research:e4:pilot
npm run research:e4
```

Resume: `status=ok` plus a PNG in `restored/` is skipped. Failures stay in the CSV and are retried.

## Scoring

`research/experiments/score_pair.py` → toolkit Wang-2004 SSIM and PSNR vs `research/data/{reference_filename}`. Same script reports Peli RMS, Immerkaer σ, Tenengrad, p5–p95, and clipping on the scored file.

Higher Tenengrad is **not** treated as restored detail. Sharpening can amplify noise and halos.
