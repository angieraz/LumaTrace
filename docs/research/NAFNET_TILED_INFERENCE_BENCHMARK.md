# Stage 5.2E — NAFNet Tiled Inference Research & Validation

**Date:** 2026-12-08  
**Model:** NAFNet-GoPro-width32 (unchanged SHA-256 `4edd6e10…7936`)  
**Runtime:** ORT Web 1.31.1 WASM  
**Scope:** Isolated experimental tiling — **production adapter / Worker / size limits unchanged**

## Recommendation (acceptance criterion 5)

### Not suitable for production yet — keep the existing **384×384** hard limit

Tiled inference is **not equivalent** to full-frame NAFNet on the same image. Even with 32 px overlap, reconstructed outputs differ from full-frame by up to **~0.05–0.13** in float `[0,1]` (order **13–33** 8-bit levels), with measurable seam-band error. NAFNet’s Simplified Channel Attention uses **global AdaptiveAvgPool2d** over each inference patch, so each tile sees a different global statistic than the full image.

Overlap reduces (but does not eliminate) discrepancy. No configuration tested here is byte-identical or near-SR-quality (SR tiling achieved max \|Δ\| ≤ 1 u8).

**Do not raise production limits or wire tiling into the Worker** until a strategy addresses global attention (e.g. Local_Base / approx. windowed SCA) and seam metrics meet an explicit product bar.

---

## 1. What was inspected

- `NAFNET_SAFE_WORKER_INTEGRATION.md` — limits 256² default / 384² hard; gates unchanged  
- `NAFNET_QUALITY_BENCHMARK.md` — motion gains; catastrophic blow-ups gated  
- Adapter: zero pad right/bottom to ×16; same-res I/O; gates before clamp  
- SR tiling used as **convention reference only** (core + halo), not copied into production NAFNet  

## 2. Experimental implementation (isolated)

| Path | Role |
|---|---|
| `scripts/nafnet/experimental/nafnet-tile-plan.mjs` | Plan cores + overlap; coverage; seam indices |
| `scripts/nafnet/experimental/nafnet-tiled-run.mjs` | Full-frame vs tiled runners; per-tile + full gates |
| `scripts/nafnet/run-tiled-inference-benchmark.mjs` | Benchmark → `docs/research/nafnet-tiled/` |
| `scripts/nafnet/verify-nafnet-tiling.mjs` | Automated coverage / seam / regression tests |

**Not modified:** `nafnet-deblur-adapter.js`, Worker files, quality-gate thresholds, engine, UI, SR.

### Tiling method

- Non-overlapping **cores**; **overlap** = halo per side (clamped at borders).  
- Infer on (core ∪ halo), pad that patch to ×16, crop pad, write **only the core**.  
- Reject entire job if any tile fails Gate A/B; then gate the reconstructed full raw image.  
- No silent clamp-as-success; no partial publish.

### Configurations tested

Tile sizes **128**, **256**; overlaps **0**, **16**, **32**.

## 3. Cases

| ID | Size | Notes |
|---|---|---|
| `photo_img1_motion` | 256×256 | Known-good photo motion (5.2C) |
| `realish_img104_shake` | 256×256 | Strong motion success |
| `synth_building_motion_L15_A30` | 256×256 | Architecture + edges |
| `synth_cross_256x256` | 256×256 | Synthetic edges crossing x=128 / y=128 |
| `synth_cross_320x256` | 320×256 | Multi-tile with 256-tile configs; within hard max |
| `real_img0_as_is` | 256×256 | Unsafe rejection check only |

Artifacts: `docs/research/nafnet-tiled/results.json`, previews under `compare/`.

## 4. Full-frame vs tiled (float RGB, vs full-frame reference)

Selected rows from `results.json` (maxAbs / seamMaxAbs):

### `photo_img1_motion` (256²)

| Config | Tiles | max \|Δ\| vs full | seam max \|Δ\| | Infer ms |
|---|---|---|---|---|
| 128 / ov0 | 4 | **0.156** | 0.156 | ~3342 |
| 128 / ov16 | 4 | 0.052 | 0.035 | ~3547 |
| 128 / ov32 | 4 | **0.047** | **0.027** | ~3804 |
| 256 / any | 1 | **0** | — | ~4700 |

### `realish_img104_shake`

| Config | max \|Δ\| | seam max |
|---|---|---|
| 128 / ov0 | 0.135 | 0.069 |
| 128 / ov16 | 0.104 | 0.031 |
| 128 / ov32 | **0.088** | **0.021** |

### `synth_building_motion_L15_A30` (hard edges)

| Config | max \|Δ\| | seam max |
|---|---|---|
| 128 / ov0 | **0.218** | 0.181 |
| 128 / ov32 | 0.105 | 0.061 |

### `synth_cross_320x256` (wider)

| Config | max \|Δ\| | seam max | Note |
|---|---|---|---|
| 128 / ov0 | 0.110 | 0.107 | |
| 128 / ov32 | **0.132** | 0.048 | Seam mean better; **global max worse** |
| 256 / ov32 | **0.045** | 0.036 | Best among multi-tile here |

**PSNR/SSIM vs clean** (where available) stayed close between full and tiled when gates passed; the decisive failure mode is **deviation from full-frame**, not necessarily clean-reference collapse.

## 5. Safety

| Check | Result |
|---|---|
| Per-tile Gate A/B | Enforced; first failing tile aborts |
| Full reconstruction gates | Enforced after stitch |
| `real_img0_as_is` tiled | **Rejected** at tile 0 (`NAFNET_QUALITY_REJECTED`) |
| Partial success | Not returned |
| Production limits | Still default 256² / hard 384² |

Gates themselves were **not** retuned.

## 6. Runtime / memory

- Full 256² ≈ **4.6–4.7 s**; four 128² tiles ≈ **3.0–3.8 s** total infer (less context, more launches).  
- Overlap increases work (larger patches).  
- Session RSS same order as 5.2D (~300+ MB with model).  
- No uncontrolled megapixel runs.

## 7. Automated tests

`node scripts/nafnet/verify-nafnet-tiling.mjs` — **10 passed**, including:

- Exact tile coverage (no gaps / duplicates)  
- Boundary halo clamp  
- Seam index generation  
- ov32 ≤ ov0 discrepancy on `photo_img1_motion`  
- Unsafe rejection  
- Source immutability  
- Production hard-max unchanged  
- Adapter alpha / dims regression on soft 64²  

npm: `test:nafnet:tiling`

## 8. Why seams persist (technical)

NAFNet blocks include **SCA = AdaptiveAvgPool2d(1) → 1×1 conv**. Pooling is over the **current tensor spatial extent**. A 128+halo tile therefore computes different channel attention than a 256 full frame → different residuals at every pixel, not only at borders. Overlap blends *context for the core* but cannot restore full-image pool statistics.

Official test configs often use **NAFNetLocal** (Local_Base) for large images; this export is plain **NAFNet**. Bridging that gap is out of scope for 5.2E.

## 9. Acceptance checklist

1. Compared tiled vs full-frame on reference-sized images — **yes**  
2. Seams / boundaries evaluated (seam bands + maxAbs) — **yes**  
3. Safety on tiles + reconstruction — **yes**  
4. Reproducible automated tests — **yes**  
5. Clear production recommendation — **do not ship tiling; keep 384² limit**  

## Stop

Stage 5.2E complete. No engine/UI integration.
