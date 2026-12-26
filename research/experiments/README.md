# LumaTrace research experiments (browser automation)

Playwright drives the **real** production UI. It does not call enhancement methods from Node, does not fake metrics, and does not change `frontend/` or `core/`.

## E2 — CLAHE parameter evaluation

Clip Limit 2/4/8 × Tile Grid Size 4/8/16 on `__dark30` / `__dark50` (the only existing tags that materially compress RMS contrast). Details: [E2/README.md](E2/README.md).

```bash
npm run research:e2
```

## E1 — Dark image correction

Brightness +30, Contrast +40, Saturation +30, Balanced preset, and Auto, on `__dark30` / `__dark50`. Details: [E1/README.md](E1/README.md).

```bash
npm run research:e1:pilot    # 3 images, both dark variants, all 5 configs
npm run research:e1          # full set (after the pilot is reviewed)
```

## E3 — Denoising (Median, Gaussian, Bilateral)

Five UI configurations on `__noise_g15` and `__noise_sp2` (100 runs + 20 baselines). Details: [E3/README.md](E3/README.md).

```bash
npm run research:e3
```

The Stage 1 three-image Median-3 pilot is archived under [E3/pilot/](E3/pilot/). `npm run research:e3:pilot` writes there and does not clobber the full matrix.

## E3 pilot (Stage 1, archived) — Median Filter 3 on `__noise_g15`

Three images only. Archived; the full matrix is `npm run research:e3`.

### Run

From the repository root (Playwright Chromium is installed on demand, same as `npm run test:browser`):

```bash
npm run research:e3:pilot
```

Equivalent:

```bash
node research/experiments/run-e3-pilot.mjs
```

The script:

1. Starts the local static server.
2. Opens `/frontend/` in headless Chromium.
3. Uploads each degraded PNG through `#file-input`.
4. Selects **Median Filter** (`data-method="median-blur"`) and sets kernel **3**.
5. Clicks **Застосувати метод** and waits until processing finishes.
6. Reads original / processed rows from the Compare quality table.
7. Exports PNG via the Export download button.
8. Computes PSNR and SSIM with `research/experiments/score_pair.py` against the **pristine 1024×1024 reference** in `research/data/` (the untagged `stem.png` from `degrade_manifest.json`), never against the noisy input.

### Outputs (archived)

```
research/experiments/E3/pilot/
  restored/     PNG exports (same filename as the degraded source)
  results.json
  results.csv
  evidence.json
```

### Resume

Results are saved after each image. Re-run the same command to continue:

- An image with `status=ok` **and** a PNG in `restored/` is skipped.
- Failed images stay in the CSV/JSON with `error` filled in and are retried on the next run.
- Nothing is silently omitted.

### PSNR / SSIM

`score_pair.py` imports `research/lumatrace_research_tools.py` (Wang 2004 SSIM, PSNR on 8-bit RGB). The reference path is `research/data/{reference_filename}` from the degrade manifest, not `*__noise_g15.png`.
