# E1 — Dark image correction (browser automation)

Playwright operates the **real** LumaTrace UI. It does not call `engine.runMethod` from Node and does not change production code.

Degraded inputs: `research/data/*__dark30.png` and `*__dark50.png`  
References: matching untagged `stem.png` (1024×1024 crop). PSNR/SSIM are **never** computed against the darkened file.

## Configurations

| id | UI control | Sliders set in the UI | What the engine actually applies |
| --- | --- | --- | --- |
| `brightness30` | `data-method="brightness"` | brightness **+30**, others 0 | `basic-adjust` brightness=30 |
| `contrast40` | `data-method="contrast"` | contrast **+40**, others 0 | `basic-adjust` contrast=40 |
| `saturation30` | `data-method="saturation"` | saturation **+30**, others 0 | `basic-adjust` saturation=30 |
| `balanced` | `data-method="balanced"` | all sliders **0** (preset) | `basic-adjust` 8 / 12 / 8 / 0 |
| `auto` | `data-method="auto"` | all sliders **0** | analysis recommendation, then that method’s defaults |

Slider ranges (from `frontend/index.html`): brightness −60…60, contrast −50…80, saturation −80…100.

`resolveEnhancementParams` only fills defaults when a slider is **0**. Leaving brightness at 0 and clicking Brightness would apply +25 or −18, not +30 — the runner therefore sets and checks the sliders before Apply.

Auto: the recommendation is read from `#rec-title[data-method]`. After every source has all five configs, `auto_vs_best.json` records whether that recommendation matches the highest-PSNR config for the same image.

## Pilot (required first)

Three images, both dark30 and dark50, all five configs (15 runs):

```bash
npm run research:e1:pilot
```

Do not run the full set until this pilot has been reviewed.

## Full E1 (after review)

All `__dark30` / `__dark50` files × five configs:

```bash
npm run research:e1
```

## Resume

Results are written after **each** image×config. Re-run the same command:

- `status=ok` plus a PNG in `restored/` is skipped.
- Failures stay in the CSV with `error` and are retried.

## Outputs

```
research/experiments/E1/
  restored/          PNG exports (`{sourceStem}__cfg-{id}.png`)
  results.json
  results.csv
  evidence.json
  summary.json       mean ± std (n) per configuration (ok rows only)
  summary.csv
  auto_vs_best.json
```

## Scoring

`research/experiments/score_pair.py` → `lumatrace_research_tools` Wang-2004 SSIM and PSNR vs `research/data/{reference_filename}` from `degrade_manifest.json`.
