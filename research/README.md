# LumaTrace research toolkit (Chapter 4)

Standalone Python tools for **academic experiments**. They generate controlled degradations, keep reference/degraded pairs, and score **PNG exports produced manually in the LumaTrace application**.

This directory is **not** part of the production UI or enhancement pipeline. The toolkit never restores images, never calls NAFNet / Real-ESRGAN / OpenCV.js / ONNX Runtime, and never uploads data.

Existing model-selection artifacts under `docs/research/` and `scripts/` are left unchanged. Do not mix those datasets with this folder unless you copy files **on purpose**.

## Installation

From the repository root (Python 3.10+ recommended):

```bash
python -m pip install -r research/requirements.txt
```

Dependencies: **NumPy**, **Pillow**. No network APIs.

## Layout

```
research/
  raw/            clean reference photographs (you add these)
  degraded/       toolkit outputs (reference copy + degraded PNGs)
  restored/       PNG exports from LumaTrace (manual)
  comparisons/    optional side-by-side strips
  metrics/        compare / summary CSV
  manifests/      degrade_manifest.json + optional sources JSON
  lumatrace_research_tools.py
  requirements.txt
  README.md
```

## LumaTrace constraints (for experiment design)

Taken from the current production code, not from older README text:

| Constraint | Value |
| --- | --- |
| App input/export | PNG, JPEG, WEBP |
| Working buffer | RGBA8 |
| AI Upscale ×4 input | max 1 048 576 pixels, max side 2048 |
| AI Deblurring input | max side 1024, max 1 MP |
| Compare of ×4 output | restored grid is 4× the LR image; PSNR/SSIM need the **original HR** reference |

Crop sources so that width and height are **multiples of 4** if you will downscale ×4 and later compare against HR. Otherwise `W//4 * 4` may not equal `W`, and `compare` will refuse the pair instead of resizing.

## Commands

Run as:

```bash
python research/lumatrace_research_tools.py <command> ...
```

### 1. `degrade`

```bash
python research/lumatrace_research_tools.py degrade --src research/raw --out research/degraded --seed 42
```

Optional:

| Flag | Meaning |
| --- | --- |
| `--crop 1024` | Center square crop. **Both** width and height must be **larger than** the crop size (e.g. &gt; 1024×1024). Smaller or equal images are skipped with a warning — they are never upscaled. |
| `--types dark,noise_g,lr` | Subset (`all` = every family) |
| `--dark 30,50` | Percent darker (multiplicative) |
| `--noise-g 10,15,25` | Gaussian σ on 8-bit RGB |
| `--noise-sp 1,2,5` | Salt-and-pepper density in percent of pixels |
| `--motion 15,25` `--motion-angle 0` | Line kernel length (px) and angle (degrees) |
| `--defocus 3,5` | Disk radius (px) |
| `--soft 1.5,2.5` | Gaussian blur σ |
| `--lr 2,4` | Integer downscale factors |
| `--sources-manifest research/manifests/sources.json` | Provenance; missing fields stay `"unknown"` |
| `--manifest-dir research/manifests` | Where `degrade_manifest.json` is written |

Original files under `--src` are **never overwritten**. A lossless PNG copy of the (possibly cropped) reference is stored as `stem.png` next to the degraded files.

### 2. `compare`

```bash
python research/lumatrace_research_tools.py compare --ref research/degraded --restored research/restored --out research/metrics/results.csv
```

AI Upscale (restored is 4× larger than `*__lr4.png`):

```bash
python research/lumatrace_research_tools.py compare --ref research/degraded --restored research/restored --out research/metrics/sr.csv --ref-suffix __hr
```

Matching:

1. Tagged names (`img01__dark30.png`) → clean reference `img01.png` (never the same-named degraded file in a mixed folder)
2. With `--ref-suffix __hr`: `img01__lr4.png` or `img01__lr4__bicubic.png` → `img01__hr.png`
3. Untagged names may match the same filename

Incompatible sizes are **errors** (`incompatible_dimensions`). The tool does not resize for metrics. Missing references become `missing_reference`.

### 3. `summary`

```bash
python research/lumatrace_research_tools.py summary --csv research/metrics/results.csv --out research/metrics/summary.csv --group-by degradation
```

Reports `mean ± standard deviation (n)` per group. Higher PSNR/SSIM is **not** treated as automatically better visual quality.

### 4. `bicubic`

Conventional ×4 (or ×2) baseline for LR files, same BICUBIC kernel as downscale:

```bash
python research/lumatrace_research_tools.py bicubic --src research/degraded --out research/restored --scale 4 --tag lr4
```

Writes `img01__lr4__bicubic.png` at `(W*scale, H*scale)`.

### 5. `visualize`

```bash
python research/lumatrace_research_tools.py visualize --ref research/degraded/img01.png --degraded research/degraded/img01__motion15.png --restored research/restored/img01__motion15.png --out research/comparisons
```

Sources are not modified. If panel sizes differ, **preview** uses nearest-neighbour scaling for layout only.

## Filename convention

| File | Role |
| --- | --- |
| `img01.png` | Unchanged reference (cropped if `--crop` was used) |
| `img01__dark30.png` / `img01__dark50.png` | Brightness ×0.70 / ×0.50 |
| `img01__noise_g10.png` `…_g15` `…_g25` | Additive Gaussian noise |
| `img01__noise_sp1.png` `…_sp2` `…_sp5` | Salt-and-pepper |
| `img01__motion15.png` `…_motion25` | Motion blur |
| `img01__defocus3.png` `…_defocus5` | Disk blur |
| `img01__soft1_5.png` `img01__soft2_5.png` | Gaussian blur |
| `img01__lr2.png` `img01__lr4.png` | Bicubic downscale |
| `img01__hr.png` | Optional HR alias for `--ref-suffix __hr` |

## Degradation definitions

Colour: operations run on **L** or **RGB** as stored (sRGB 8-bit, not linearized). **Alpha is copied**, except resolution change (alpha is bicubic-resized). Values are clipped to 0…255. Noise uses a child RNG derived from `--seed` + filename + tag (order-independent).

| Family | Model |
| --- | --- |
| Brightness | `out = clip(rgb * (1 - percent/100))` |
| Gaussian noise | `out = clip(rgb + N(0, σ))` per channel, σ in 8-bit units |
| Salt-and-pepper | Each pixel independently: density `p`; half salt (255), half pepper (0), all RGB channels together |
| Motion | Line kernel of length L px, bilinear splat, angle in degrees, reflect convolution |
| Defocus | Disk kernel of radius R |
| Gaussian blur | Separable-equivalent 2D Gaussian, radius `ceil(3σ)`, reflect convolution |
| Resolution | Pillow `Image.BICUBIC`, size `(W//f, H//f)` |

## PSNR and SSIM

Documented definitions — do not change them between experiments.

**PSNR** (dB), `data_range = 255`:

\[
\mathrm{PSNR} = 10\log_{10}\frac{255^{2}}{\mathrm{MSE}},\quad
\mathrm{MSE}=\mathrm{mean}((x-y)^{2})
\]

over all compared samples (all RGB channels, or the single gray plane). Identical images → `inf`. Alpha is ignored.

**SSIM** (Wang et al., IEEE TIP 2004): 11×11 Gaussian window, σ = 1.5, K1 = 0.01, K2 = 0.03, L = 255, population second moments, reflect padding, mean of the SSIM map. **RGB:** mean of per-channel SSIM. **Gray:** one channel.

These numbers need a **reference image**. They are not the in-app Tenengrad / Immerkaer diagnostics.

## Dataset preparation

1. Put clean images in `research/raw/` (PNG recommended).
2. Optional: copy `manifests/sources.template.json` to `manifests/sources.json` and fill **real** URL / dataset / license. Leave `"unknown"` when unknown. Never invent credits.
3. Prefer sizes that fit the LumaTrace method you will run (see table above).
4. For super-resolution, keep HR width/height divisible by 4; optionally copy `stem.png` to `stem__hr.png` in the reference folder.

## Experiment workflow

1. Place clean images in `raw/`.
2. Generate degraded copies (`degrade`).
3. Open **degraded** PNGs in LumaTrace (not the toolkit).
4. Apply the method that matches the degradation (e.g. brightness, median, NAFNet, AI Upscale ×4).
5. Export **PNG** into `restored/`, keeping the degraded filename (`img01__dark30.png`).
6. Run `compare`.
7. Run `summary`.
8. Use the CSV files in Chapter 4. Do not claim that a larger PSNR always means a better picture.

Bicubic ×4 is an extra **baseline** for the LR set, not a LumaTrace method.

## Tests

```bash
python -m unittest discover -s research/tests -v
```

Fixtures are tiny synthetic arrays. No external photo dataset is required.

## Known limitations

- Restoration is **manual** in LumaTrace; this toolkit will not call the app.
- JPEG/WEBP sources are converted to PNG on degrade; JPEG artifacts in the original remain.
- SSIM/PSNR require aligned equal-sized arrays; ×4 results must be scored against HR.
- Motion kernels of even length are slightly off-centre (integer grid).
- Preview scaling in `visualize` is not a metric.
- Not a universal quality score.

## Production isolation

Do not import this package from `frontend/` or `core/`. Do not add it to the browser bundle.
