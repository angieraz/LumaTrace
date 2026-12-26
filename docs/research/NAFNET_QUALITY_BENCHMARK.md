# Stage 5.2C — NAFNet AI Deblurring Image Quality Benchmark

**Date:** 2026-12-08  
**Model:** `vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx`  
**SHA-256:** `4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936`  
**Runtime:** ONNX Runtime Web **1.31.1** WASM (`numThreads=1`) — same stack as Stage 5.2B  
**Artifacts:** `docs/research/nafnet-quality/` (`manifest.json`, `results.json`, PNGs, contact sheets)

## Final verdict

### PARTIALLY VERIFIED

NAFNet-GoPro-width32 produces **clear, measurable restoration on many motion-blurred natural photographs** (typical **+2 to +9 dB PSNR** and SSIM gains when stable). It is **not** a safe general blur fixer: **~10/81** referenced cases suffered **catastrophic numerical blow-ups** (raw values to ±100, clip rates &gt;70–98%, restored PSNR collapsing toward ~4–6). Gaussian synthetic stress and some near-sharp / high-contrast inputs are especially unsafe. Text restoration is weak. Stage 5.2D must treat this as a **conditional** method with guards, not an unconditional pipeline step.

---

## 1. Dataset description

Prepared by `scripts/nafnet/prepare-quality-dataset.py` (seed **20261208**), size default **256×256**.

| Kind | Count | Reference? | Description |
|---|---|---|---|
| `synthetic` | 60 | Yes | Procedural landscape, building, text, texture, vegetation, natural |
| `photo_synthetic` | 21 | Yes | Windows wallpaper/lock-screen crops + recorded blur kernels |
| `real_noref` | 5 | **No** | Real photo crops as-is — **visual only**, no PSNR/SSIM |
| `perf` | 3 | Yes | 128 / 256 / 512 timing tensors |

**Content coverage:** landscapes, architecture/buildings, text/fine rules, textures, vegetation, natural composites, and real photograph crops (Theme1 / Screen wallpapers).

Directory layout:

```text
docs/research/nafnet-quality/
  clean/ blurred/ restored/     # referenced pairs + restorations
  real_inputs/ real_restored/   # no-reference inputs
  meta/examples_*.png           # contact sheets
  manifest.json results.json summary.json
```

## 2. Blur generation parameters

All degradations use OpenCV with `BORDER_REFLECT_101`. Parameters are recorded per entry in `manifest.json`.

| Type | Parameters |
|---|---|
| **Linear motion** | lengths `{9,13,15,17,19,21,23,27}`; angles `{0,15,25,30,70,90,135}`°; kernel = rotated line, normalized |
| **Gaussian** | σ `{1.0, 2.0, 2.5, 3.5}`; ksize = `2*ceil(3σ)+1` |
| **Defocus-like** | disk radius `{3,5,6,7,8}`; uniform circular kernel |

**Padding at inference (not degradation):** external **constant-zero** pad on right/bottom to multiples of 16 (official NAFNet `F.pad`), then crop — via `scripts/nafnet/nafnet-wasm-lib.mjs`.

## 3. Before/after examples

Contact sheets (clean | blurred | restored):

- Success-oriented: [`nafnet-quality/meta/examples_success.png`](nafnet-quality/meta/examples_success.png)
- Failure / blow-up: [`nafnet-quality/meta/examples_failure.png`](nafnet-quality/meta/examples_failure.png)
- Real no-reference: [`nafnet-quality/meta/examples_real_noref.png`](nafnet-quality/meta/examples_real_noref.png)

**Illustrative successes (PSNR Δ):**

| ID | ΔPSNR | ΔSSIM |
|---|---|---|
| `realish_img104_shake` | **+9.36** | +0.107 |
| `realish_img104_moving` | **+7.42** | +0.058 |
| `synth_landscape_motion_L17_A135` | +4.69 | +0.029 |
| `synth_building_motion_L15_A30` | +4.62 | +0.494 |
| `photo_img1_motion` | +3.86 | +0.107 |
| `photo_img100_motion` | +3.20 | +0.094 |

**Illustrative failures:** see §6.

## 4. PSNR and SSIM tables

Metrics vs clean reference after **clamp-to-[0,1]** then comparison. Full rows: `results.json`.

### Overall (81 referenced quality cases)

| | Value |
|---|---|
| Mean ΔPSNR | **−1.87** (pulled down by catastrophes) |
| Mean ΔSSIM | **−0.036** |
| Improved PSNR / SSIM | **55 / 62** of 81 |
| Worsened PSNR (&lt; −0.1) | 22 |
| Catastrophes (restored PSNR &lt; 10) | **10** |

### By degradation type

| Type | n | Mean ΔPSNR | Mean ΔSSIM | PSNR improved |
|---|---|---|---|---|
| Motion | 38 | −0.67 | +0.009 | 27 |
| Gaussian | 19 | **−5.44** | −0.168 | 8 |
| Defocus | 24 | −0.95 | −0.003 | 20 |

### Motion blur excluding catastrophes (restored PSNR &gt; 10)

| Subset | n | Mean ΔPSNR | Mean ΔSSIM |
|---|---|---|---|
| All stable motion | 35 | **+2.11** | **+0.086** |
| Photo / shake / moving proxies | 12 | **+3.51** | **+0.070** |

### By content category (all referenced in category)

| Category | n | Mean ΔPSNR | Notes |
|---|---|---|---|
| landscape | 10 | +0.62 | Mild motion helps; light blur sometimes slightly worse |
| natural_photograph | 6 | **+2.03** | Strongest *mean* among GT photo crops |
| building | 10 | −2.56 | Motion helps; **Gaussian catastrophic** |
| texture | 10 | −3.79 | Mid/high Gaussian blow-ups |
| text | 10 | −0.11 | Little recovery; edges remain soft |
| vegetation / natural | 10 each | ~−1.0 to −1.5 | Mostly small gains except rare blow-ups |

## 5. Real-photograph observations

### No-reference crops (`real_*_as_is`)

No PSNR/SSIM claimed (no clean ground truth).

| ID | Clip % | Raw range | Visual note |
|---|---|---|---|
| `real_img101_as_is` | 1.5% | ≈[−0.01, 1.00] | Stable; mild local contrast change, no obvious hallucination |
| `real_img104_as_is` | 0.6% | ≈[−0.02, 1.02] | Stable; subtle sharpening, low artifact |
| `real_img10_as_is` | 3.5% | ≈[−0.09, 1.09] | Mostly stable |
| `real_img13_as_is` | **95.9%** | ≈[−52, 61] | **Severe corruption** after clamp — posterized / wrong colors |
| `real_img0_as_is` | **97.8%** | ≈[−127, 116] | **Unusable** — model unstable on this content |

### Photo-sourced blur with GT (camera-shake / motion / soft proxies)

- **img104 / img13 / img10 / img1 / img100:** motion and soft variants often look **clearly deblurred** (edges recovered, less streaking) with modest clipping (&lt;3%).
- **img0** shake/moving/soft: **total failure** despite having mild blur vs a high-PSNR clean crop — treated as a hard failure case for product gating.
- Sharper edges alone were **not** treated as success when accompanied by ringing or color blow-up; success required both metric gain and stable raw range.

## 6. Failure cases

1. **Numerical blow-up (10 cases):** raw outputs with |v| ≫ 1, clipPct often &gt;90%, restored image dominated by clamped 0/255 noise. IDs include all `realish_img0_*`, several `synth_building_gauss_*`, `synth_texture_gauss_s{2,3.5}`, `synth_natural_gauss_s1.0`, `synth_vegetation_motion_L21_A90`.
2. **Gaussian blur:** mean ΔPSNR strongly negative; GoPro-trained motion prior does not generalize reliably to isotropic blur — sometimes **destroys** the image.
3. **Text:** metrics nearly flat; glyphs remain smeared; not suitable as a document deblurber.
4. **Light blur / near-sharp inputs:** occasional metric regression (e.g. landscape motion L9) or catastrophic instability (img0/img13 as-is).
5. **Vertical long motion on vegetation** (`L21_A90`): isolated blow-up despite other vegetation motions succeeding.

**Implication:** any Stage 5.2D Worker must detect unstable outputs (e.g. clipPct / max\|raw\| gates) and refuse or fall back — never silently show clamped garbage.

## 7. Output clamping analysis

- **NaN / Inf:** **none** observed in sampled and full-run clamping fields.
- **Raw outside [0,1]:** common even on successes (small overshoot); on failures, extremes to **±100+**.
- **Policy used for metrics/PNG:** `clamp(v, 0, 1)` then `round(v*255)` → uint8 PNG.
- **RGB channels:** all three channels participate in blow-ups when they occur (see `clampingSamples` in `results.json`); no single-channel-only failure mode identified.
- Clamping **hides** instability in the PNG but **does not** recover signal — metrics correctly show collapse.

## 8. Performance measurements

ORT Web 1.31.1 WASM, single-thread, after session create ~**3.2 s**.

| Size | Inference mean | Preprocess sample | Notes |
|---|---|---|---|
| 128×128 | **~1189 ms** | ~0.1 ms | 2 runs |
| 256×256 | **~6138 ms** | ~0.3 ms | 2 runs |
| 512×512 | **~30268 ms** | ~2.6 ms | 1 run (budget) |

Pre/postprocessing is negligible vs inference. Full-resolution photos without tiling would be too slow/heavy for interactive UI; tiling remains a 5.2D concern. No uncontrolled megapixel runs were executed.

## 9. Recommended use cases and limitations

**Appropriate (with guards):**

- Camera-shake / linear motion blur on **natural photographs**
- Moderate defocus on photo content (smaller, less consistent gains)
- Preview sizes around 256² when ~6 s WASM latency is acceptable

**Not recommended:**

- Document / text deblurring
- Strong isotropic Gaussian “soft focus” as primary target
- Blind apply-to-every-image (sharp or unknown content) — risk of catastrophic artifacts
- Expecting GoPro-motion weights to match all blur physics

**Product constraints for later stages:**

- Always clamp for display, but also **reject** high `clipPct` / extreme raw maxima
- Keep method **opt-in**, not Auto/Balanced default
- Plan tiling + overlap; 512² ≈ 30 s WASM is already a warning

## 10. Recommendation for Stage 5.2D

Proceed to Worker scaffolding **only as a guarded, opt-in AI Deblur path**:

1. Reuse verified preprocess/pad/clamp from the harness.  
2. Add **output sanity checks** (finite, clipPct threshold, max abs raw).  
3. Start with **motion-blur-oriented** UX copy; do not claim general deblur.  
4. Measure tiled large images next; do not register into Auto.  
5. Keep Upscale isolated; no engine registration until guards + UX copy are explicit.

---

## Reproducibility

```text
python scripts/nafnet/prepare-quality-dataset.py
node scripts/nafnet/run-quality-benchmark.mjs
python scripts/nafnet/analyze-quality-results.py
```

No new npm dependencies. Existing NAFNet/SR verification scripts untouched. No UI / engine / Worker / Upscale changes in this stage.

## Stop

Stage 5.2C complete. Do not start 5.2D automatically.
