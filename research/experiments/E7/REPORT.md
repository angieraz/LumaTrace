# E7 — Performance benchmark report

**Date:** 2026-12-19T18:27:31Z  
**Audit:** PASS WITH WARNINGS

## Methodology

Each benchmark point was executed through the production LumaTrace UI: upload, method selection, parameter controls, and `#apply-method`. Node did not call the enhancement engine.

For each of the 10 points the runner performed one cold-start run on a fresh page, then 3 warm runs on the same page. Wall-clock time is the interval from the Apply click until the UI left the processing state. Cold and warm results are not combined.

Warm summaries use successful (`ok`) runs only. A NAFNet quality rejection is stored as `rejected` and is excluded from the warm median. Failed and timed-out attempts are kept in `results.json`.

Engine duration is `getState().lastDurationMs` when the UI returned a number. Otherwise the field is empty. Peak memory is empty because a reliable peak measurement was not available.

CLAHE used clip limit 2 and tile grid 8. Bilateral Filter used diameter 5, sigmaColor 50, and sigmaSpace 50. AI methods have no sliders.

Inputs are the files in `inputs/`, generated from one pristine crop. The 2048×2048 file is a LANCZOS upscale of the 1024 crop.

The first pass failed on warm runs 1 and 3 because re-selecting the same file did not fire the upload change event. Those 16 failed attempts are preserved. The runner then reloaded the page, so the following warm-run-2 successes were not warm measurements. Those 8 records are kept and marked `protocol_valid: false`. After the upload fix, the missing warm slots were measured again. Resume warmups restored a loaded runtime and are excluded from both cold and warm summaries.

`session.json` was rewritten at the start of the resume session. Its free-memory value is the resume session, not the first session.

## Hardware and software

| Item | Value |
| --- | --- |
| CPU | AMD Ryzen 7 3700U with Radeon Vega Mobile Gfx   |
| Logical CPUs | 8 |
| RAM bytes | 14942347264 |
| Free RAM bytes at session start | 3455746048 |
| OS | win32 10.0.19045 |
| Node | v24.21.0 |
| Browser | Playwright Chromium, headless |
| Application | LumaTrace production tree, package version 0.2.0 |

## Results

Times are milliseconds.

| Point | Method | Input | Cold wall | Warm n | Warm median | Warm min | Warm max | Warm std |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| clahe_1024 | clahe | 1024×1024 | 816 | 3 | 145.0 | 137 | 167 | 15.5 |
| clahe_2048 | clahe | 2048×2048 | 1027 | 3 | 453.0 | 435 | 491 | 28.6 |
| bilateral_1024 | bilateral-filter | 1024×1024 | 582 | 3 | 168.0 | 156 | 176 | 10.1 |
| bilateral_2048 | bilateral-filter | 2048×2048 | 1076 | 3 | 613.0 | 591 | 631 | 20.0 |
| upscale_256 | ai-upscale-x4 | 256×256 | 10534 | 3 | 9894.0 | 9003 | 9966 | 536.4 |
| upscale_512 | ai-upscale-x4 | 512×512 | 49279 | 3 | 71366.0 | 49398 | 93316 | 21959.0 |
| upscale_1024 | ai-upscale-x4 | 1024×1024 | 196790 | 3 | 313539.0 | 288898 | 371678 | 42504.6 |
| nafnet_512 | ai-deblur-nafnet-gopro-w32 | 512×512 | 27372 | 0 | — | — | — | — |
| nafnet_748 | ai-deblur-nafnet-gopro-w32 | 748×748 | 33111 | 0 | — | — | — | — |
| nafnet_1024 | ai-deblur-nafnet-gopro-w32 | 1024×1024 | 145858 | 3 | 111037.0 | 108106 | 164778 | 31907.2 |

![Warm-run median wall time](timing_chart.png)

The chart uses a logarithmic time axis so the sub-second CLAHE and Bilateral medians remain visible beside the AI methods. NAFNet 512 and 748 have no successful warm median and are omitted from the chart.

### Rejected NAFNet runs

The forest-road inputs at 512×512 and 748×748 were rejected by the quality gate on the cold run and on all three warm runs. Those durations are real UI executions. They are not successful restoration timings.

| Point | Cold wall ms | Rejected warm walls ms | Rejected warm median ms |
| --- | ---: | --- | ---: |
| nafnet_512 | 27372 | 25511, 27567, 28776 | 27567.0 |
| nafnet_748 | 33111 | 29261, 26778, 31825 | 29261.0 |

## Counts

| Item | Value |
| --- | ---: |
| Result records | 72 |
| Successful records | 48 |
| Rejected records | 8 |
| Failed or timed-out records | 16 |
| Resume warmup records | 8 |

## Limitations

- Peak memory was not measured.
- CLAHE and Bilateral Filter engine duration is reported only when the UI exposed it.
- Initialization splits are reported only when the progress or status log contained the labels.
- Methods do different work. Compare each method with itself across input size.
- The 2048 input is an upscaled 1024 crop.
- NAFNet 748×748 is padded internally to 752×752; the uploaded and published size remains 748×748.
- Three warm runs describe this machine and this session. They are not a general scalability proof.

## Conclusions

- clahe: warm median wall time increased from the smallest to the largest measured input (1024×1024 median 145.0 ms; 2048×2048 median 453.0 ms).
- bilateral-filter: warm median wall time increased from the smallest to the largest measured input (1024×1024 median 168.0 ms; 2048×2048 median 613.0 ms).
- ai-upscale-x4: warm median wall time increased from the smallest to the largest measured input (256×256 median 9894.0 ms; 512×512 median 71366.0 ms; 1024×1024 median 313539.0 ms). The 512 and 1024 warm runs varied widely, so these medians are not a stable scaling curve.
- ai-deblur-nafnet-gopro-w32: fewer than two warm medians are available, so no resolution comparison is made.
- NAFNet 512×512 and 748×748 were rejected on every run, so a successful three-size NAFNet comparison is not available.
- These statements describe the measured medians only. They are not a scalability model.

## Problems

None.

## Warnings

- nafnet_512: successful warm runs 0 < 3
- nafnet_748: successful warm runs 0 < 3
- 8 successful records are excluded from warm summaries because the page was reloaded before them
