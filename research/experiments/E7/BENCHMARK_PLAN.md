# E7 — Performance benchmark plan

**Status:** plan only. The timed benchmark has not been run.  
**Date:** 2026-12-19

This is a performance experiment. PSNR and SSIM are not E7 outcomes.

## Matrix

| Method | Method ID | Input | Configuration | Expected output |
| --- | --- | --- | --- | --- |
| CLAHE | `clahe` | 1024×1024 | clipLimit 2, tileGridSize 8 | 1024×1024 |
| CLAHE | `clahe` | 2048×2048 | clipLimit 2, tileGridSize 8 | 2048×2048 |
| Bilateral Filter | `bilateral-filter` | 1024×1024 | d 5, sigmaColor 50, sigmaSpace 50 | 1024×1024 |
| Bilateral Filter | `bilateral-filter` | 2048×2048 | d 5, sigmaColor 50, sigmaSpace 50 | 2048×2048 |
| AI Upscale ×4 | `ai-upscale-x4` | 256×256 | none | 1024×1024 |
| AI Upscale ×4 | `ai-upscale-x4` | 512×512 | none | 2048×2048 |
| AI Upscale ×4 | `ai-upscale-x4` | 1024×1024 | none | 4096×4096 |
| AI Deblurring | `ai-deblur-nafnet-gopro-w32` | 512×512 | none | 512×512 |
| AI Deblurring | `ai-deblur-nafnet-gopro-w32` | 748×748 | none | 748×748 |
| AI Deblurring | `ai-deblur-nafnet-gopro-w32` | 1024×1024 | none | 1024×1024 |

Inputs: `research/experiments/E7/inputs/`, listed in `input_manifest.json`.

## Runs

For each of the 10 combinations:

1. One cold-start run on a fresh page, after a fresh navigation. Record initialization separately from the later warm runs.
2. At least 3 warm runs on the same page after that method and model or OpenCV runtime are already loaded.

Cold-start and warm-run statistics are reported separately. A warm median must not include the cold run.

Each record stores input width and height, method ID, configuration, run number, cold or warm, wall-clock ms, engine duration when `getState().lastDurationMs` is a number, status, and error text.

Statuses: `ok`, `rejected`, `failed`, `timeout`.

A NAFNet quality rejection is `rejected`. Its duration is kept and is not mixed into the successful warm median.

## Timing

- Wall clock: from the Apply click until the UI leaves the processing state.
- Engine duration: `getState().lastDurationMs` when present. AI Upscale and NAFNet expose it. CLAHE and Bilateral Filter did not expose it in the readiness probe (`lastDurationMs` was null). Leave the field empty. Do not copy wall time into it.
- Cold initialization:
  - CLAHE and Bilateral: time from Apply until OpenCV initialization finishes, using the status text `Завантаження OpenCV…` / `Ініціалізація OpenCV…`, then the processing interval.
  - AI Upscale: progress label `ініціалізація моделі` until the first tile message.
  - NAFNet: progress label `ініціалізація моделі` until `інференс`.
- If a progress label is missed, leave that split empty. Do not invent it.

Warm-run summaries: median, minimum, maximum, and sample standard deviation (n−1). With 3 warm runs the sample standard deviation is defined.

## Memory

Do not report `performance.memory` as peak memory. In the readiness probe it returned a quantized heap size of 10,000,000 bytes.

Do not sum every `chrome` process on the machine. The readiness probe saw the user's normal Chrome processes as well as Playwright.

If memory is recorded, sample Working Set only for the Playwright browser process tree, launched with its own user-data directory, and label the value as a sampled working set. If that sampling is not in place, leave peak memory empty.

## Timeouts

| Path | Limit |
| --- | --- |
| OpenCV load | 30 s |
| NAFNet inference | 600 s |
| AI Upscale request | 600 s |
| AI Upscale per tile | 120 s |
| Harness wait | above the method timeout; a harness timeout is recorded as `timeout` |

CLAHE and Bilateral Filter have no method-level timeout. The harness wait must be long enough for 2048×2048 and must still record a timeout if the page never finishes.

## Execution rules

- Drive `#file-input`, `.method[data-method]`, the method sliders, and `#apply-method`.
- Do not call `engine.runUiEnhancement` or a worker from Node.
- Do not resize an input to satisfy a model limit.
- Do not change production limits, models, gates, or UI.
- Keep failed and timed-out records.
- Resume must not duplicate a completed run number.
- Use one browser, this application tree, and this machine for the whole matrix.
- Record free physical memory at the start of the session.

## Outputs to create when the benchmark runs

- `results.json`, `results.csv`
- `summary.csv`
- `evidence.json`
- `REPORT.md`
- `AUDIT.md`

Those files are not written by this readiness stage. Empty timing files would look like measured results.
