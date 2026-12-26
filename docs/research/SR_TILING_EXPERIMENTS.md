# Real-ESRGAN ×4 tiling — overlap experiments (Stage 4.2D)

Script: `scripts/sr/tile-overlap-experiment.mjs` (real model `realesr-general-x4v3`,
SHA-256 `1940a93e…f112`, ONNX Runtime Web 1.31.1 WASM, single thread, Node).
Raw numbers: `docs/research/sr-tiling/results.json`. Seam crops: `docs/research/sr-tiling/*.png`.

## Tiling convention

| Term | Meaning |
|---|---|
| `tileSize` | Edge of the **core** tile in input pixels. Cores partition the image exactly (row-major, edge cores may be smaller). |
| `overlap` | **Halo added on each side** of a core, clamped at image borders. Neighbouring inference regions share `2 × overlap` input pixels. |
| Output | Each core is inferred with its halo; only the core is written, at exactly `4 × core` coordinates. The halo output is cropped. |

An image no larger than one tile is a single tile without halo, which is identical to untiled inference.

Expectation from the architecture: SRVGGNetCompact applies 34 successive 3×3 convolutions,
so each output pixel depends on input within ~34 px. A halo ≥ 34 px should make tiled output
equal to untiled up to float summation-order effects.

## Method

- Untiled reference: the same verified adapter on the whole image (one inference).
- Tiled: the production code path `upscaleImageFrameX4Tiled` (same pre/postprocessing, same session).
- Deterministic photo-like synthetic content (gradients, texture, hard edges, mild noise).
- Metrics over RGB of the ×4 output: max |Δ|, MAE, PSNR, number of differing values,
  **seam-band** MAE/max (output pixels within 8 px of an internal tile boundary),
  interior MAE, and seam step excess (mean luminance |step| across each seam in the tiled output
  minus the same step in the reference; > 0 means a visible edge was introduced).
  Step excess: overlap 8 → 0.876, 16 → 0.277, 32 → 0.0002, ≥ 48 → 0.
- Acceptance target fixed **before** measuring: `max |Δ| ≤ 1` and `seam-band MAE ≤ 0.05`.

## Experiment A — 384×384, tileSize 128 (3×3 tiles, 4 internal seams)

Untiled reference inference: 26.8 s.

| Overlap / side | Shared | max \|Δ\| | MAE | PSNR (dB) | Band MAE (max) | Differing values | Time | Overhead | Result |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|
| 8 | 16 | 21 | 0.13385 | 53.63 | 0.90735 (21) | 675,706 (9.55 %) | 32.3 s | ×1.17 | fail |
| 16 | 32 | 9 | 0.02896 | 62.62 | 0.29891 (9) | 188,729 (2.67 %) | 48.2 s | ×1.36 | fail |
| **32** | 64 | **1** | 0.00000 | 107.09 | 0.00003 (1) | 9 (0.0001 %) | 60.3 s | ×1.78 | **pass** |
| 48 | 96 | 0 | 0 | ∞ | 0 (0) | 0 | 69.6 s | ×2.25 | pass (identical) |
| 64 | 128 | 0 | 0 | ∞ | 0 (0) | 0 | 96.3 s | ×2.78 | pass (identical) |
| 72 | 144 | 0 | 0 | ∞ | 0 (0) | 0 | 95.3 s | ×3.06 | pass (identical) |

## Experiment B — 512×512, default tileSize 256 (2×2 tiles), confirmation

Untiled reference inference: 53.4 s.

| Overlap / side | max \|Δ\| | PSNR (dB) | Band MAE (max) | Differing values | Time | Overhead | Result |
|---:|---:|---:|---:|---:|---:|---:|:---:|
| **32** | **1** | 112.14 | 0.00003 (1) | 5 of 12,582,912 | 77.0 s | ×1.27 | **pass** |
| 48 | 0 | ∞ | 0 (0) | 0 | 81.6 s | ×1.41 | pass (identical) |

## Visual seams

Crops are taken at a four-tile intersection; diff images are |tiled − reference| × 32.

- Overlap 8: visible seam lines and edge errors along the tile boundaries (`A-384-tile128-overlap8-diff-x32.png`).
- Overlap 16: faint but visible seam cross (`A-384-tile128-overlap16-diff-x32.png`).
- Overlap 32: diff image is black at ×32 amplification (`A-384-tile128-overlap32-diff-x32.png`).
- Overlap ≥ 48: no differences at all.

## Additional validation (scripts/verify-super-resolution-tiling.mjs, overlap 32)

- Default tiles: 257×257, 300×120, 131×389 and RGBA 300×80 tiled outputs are byte-identical in RGB to untiled.
- tileSize 64 (6 internal seams) on photo-like and high-contrast stress content: max |Δ| 1, 2 values differ.
- Control with overlap 0: max |Δ| 59, seam-band MAE 3.37, which shows the check detects seams.

## Decision

**Default overlap = 32 px per side** (64 px shared), the smallest tested value meeting the
pre-set target in both experiments and in the stress tests. It is **not** byte-identical in
general: a handful of values differ by exactly 1 level (≤ 0.0001 % of values), far below
visibility. Overlap 48 was byte-identical in every measurement here, at ~11 % more inference
at tileSize 256 (×1.41 vs ×1.27). That is not claimed for all possible inputs.

Overlaps 8 and 16 fail the target and show seams; they must not be used.
