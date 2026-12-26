# Stage 5.4A — NAFNet-64 UniMotionDeblur: Model Verification

**Date:** 2026-12-08  
**Scope:** Isolated research only. Production NAFNet adapter/Worker/engine/UI/Upscale untouched.  
**Artifacts:** `docs/research/nafnet64-unimotion/` · scripts: `scripts/nafnet64-unimotion/`

---

## Final verdict

### VERIFIED WITH RISKS

Technical path works: exact UniMotionDeblur NAFNet-64 checkpoint identified, provenance hashed, **Apache-2.0** stated on the official weight model card, self-export ONNX (opset 17) with **Torch↔ORT parity passed**, and ORT Web **1.31.1 WASM** inference succeeded at 128–512.

**Not recommended as a drop-in replacement or quality upgrade** for LumaTrace’s current NAFNet-GoPro-width32 path:

- On the curated motion/shake cases where w32 is strong, UniMotion-w64 often **loses several dB** (up to **≈ −10.6 dB** vs w32 on `realish_img104_shake` / `_moving`).
- Reported GoPro PSNR for this checkpoint is **32.36** (dbis card) vs Megvii GoPro-width64 **≈33.71** and LumaTrace’s GoPro-width32 baseline **≈32.87** (Stage 5.1).
- ONNX **≈272 MB** (≈4× w32) and WASM RSS **≈1.0–1.1 GB** after load — heavy for ~4 GB free RAM with Upscale co-resident.
- Same **Simplified Channel Attention / `GlobalAveragePool`** family as w32 (**36× GAP** in export) → tiled large-photo correctness remains unsuitable without Local/windowed SCA work.

Stability upside observed: on `synth_texture_gauss_s2.0`, w32 **catastrophically blew up** (clip ≈98%, PSNR ≈3) while UniMotion stayed bounded (clip 0%, PSNR ≈25.6). That is a **risk-profile difference**, not a general quality win.

**Do not start Stage 5.4B / production integration without explicit approval.**

---

## 1. Exact model identity

| Field | Value | Status |
|-------|-------|--------|
| Product name (this stage) | **NAFNet-64 UniMotionDeblur** (plain inference) | — |
| Official author checkpoint | `ckpts/NAFNet64/uniMotionDeblur.pth` | VERIFIED download |
| Author HF repo | https://huggingface.co/XintianMao1997/UniMotionDeblur @ `b45deabc5c3494cf7ee33b0d2abc71a819831797` | VERIFIED |
| Author code / paper weights | DeepRFTv3 / UniMotionDeblur, arXiv:**2610.12941**; commit `65cbda27500ebcb5349dd61e84a13be91cff0a49` (INVOKERer/DeepRFTv3) | RESEARCH ONLY / card |
| Architecture | **NAFNet**, `width=64`, `enc=[1,1,1,28]`, `middle=1`, `dec=[1,1,1,1]` | VERIFIED (YAML + load) |
| Training sets | GoPro, HIDE, REDS, RSBlur, LOLBlur, RealBlur-J, RealBlur-R | VERIFIED (train YAML) |
| Param group used | `params_ema` | VERIFIED |
| Key quirk | Decoders stored as `decoder{i}.*` (not megvii `decoders.{i}.*`) — remapped for export | VERIFIED |

### Do not confuse with

| Artifact | What it is | Why not this stage’s candidate |
|----------|------------|--------------------------------|
| LumaTrace `nafnet-gopro-w32` | Official Megvii GoPro **width32** | Different width + training |
| Megvii / dbis **NAFNet-64 GoPro** | GoPro-only width64 | Different weights |
| **dbisf-NAFNet-64** | Compressed GoPro-64 conversion | Explicitly excluded by brief |
| **dbis-NAFNet-UniMotionDeblur** | Same UniMotion weights with **`tlc: exact`** (Local/TLC) | Different inference semantics; we verified **plain** |

### dbis mirrors (same source MD5)

| dbis id | Notes | SHA-256 (safetensors card) |
|---------|-------|----------------------------|
| `dbis-NAFNet64plain-UniMotionDeblur` | `tlc: null`, pad replicate — **matches our plain export intent** | `4580fc14…217b` |
| `dbis-NAFNet-UniMotionDeblur` | `tlc: exact` | `fe56ca6a…58f0` |

deblurring.io download row lists `dbis-NAFNet64plain-UniMotionDeblur` (271 MB) for UniMotion training.

---

## 2. Provenance and license

### Checkpoint hashes (VERIFIED)

| File | Bytes | MD5 | SHA-256 |
|------|------:|-----|---------|
| `uniMotionDeblur.pth` | 543,566,686 | **`6c266a96f3418965213c92a3aa64e55c`** (matches dbis JSON) | `2244e726292611867e1c8b46064025c8223779472c7866cd11984162835e31a8` |
| Self-export ONNX | 272,001,137 | — | `763a6f9d988fa7e6e1ca873db452aae830771fee88bd8f650c39120e75611c75` |

### Licenses

| Layer | Terms | Status |
|-------|-------|--------|
| **Weights** (HF `XintianMao1997/UniMotionDeblur`) | Model card / README frontmatter: **`license: apache-2.0`** | PARTIALLY VERIFIED (stated on HF; not a separate LICENSE file inside the ckpt tree) |
| dbis redistributed safetensors | `LICENSE.md` repeats Apache-2.0 from that model card | PARTIALLY VERIFIED |
| NAFNet **architecture** | MIT (megvii-model) | RESEARCH ONLY / known from NAFNet |
| DeepRFTv3 **code repo** | dbis card: “states no license” | RESEARCH ONLY — **do not assume code terms cover anything beyond weights** |
| deblurring-is-solved **benchmark code** | MIT (Nikita Alutis) except NOTICE ports | PARTIALLY VERIFIED |
| deblurring.io download table | Row still shows **“no license stated”** for this UniMotion NAFNet line | VERIFIED page text — **stale/inconsistent with HF card** |

### Commercial / redistribution

- **Weight license as published on Hugging Face is Apache-2.0** → redistribution with NOTICE/attribution is generally allowed.
- Caveats: DeepRFTv3 code has no stated license; download.html inconsistency; Apache requires preserving notices and stating modifications (our key remap + ONNX export count as modifications of the work’s binary form).
- **Not marked NOT LICENSE-CLEARED**, but product counsel should still treat the HF card + Apache NOTICE as required packaging if Stage 5.4B ever ships.

**Authors:** Xintian Mao et al. (UniMotion / DeepRFTv3 paper). Architecture: Chen et al., NAFNet, ECCV 2022.

**Immutable pins used here:** HF model revision `b45deabc…1797`; source URL pinned in dbis JSON; deblurring-is-solved HEAD observed `509070e38d2c` (docs only).

---

## 3. Architecture and tensor contract

| Item | Value | Status |
|------|-------|--------|
| Network | Plain `NAFNet` (not TLC/Local in this export) | VERIFIED |
| Width | 64 (~**67.9M** params; counted **67,888,835**) | VERIFIED |
| I/O | Same-res RGB residual | VERIFIED |
| Layout | **NCHW** | VERIFIED |
| Dtype | float32 | VERIFIED |
| Names | `input` → `output` | VERIFIED |
| Norm | `[0,1]` float (LumaTrace convention; matches NAFNet) | PARTIALLY VERIFIED |
| Pad multiple | **16** (4 encoder downs), zero pad right/bottom then crop | VERIFIED |
| Dynamic H/W | Yes (export `dynamic_axes` on H/W) | VERIFIED |
| Global ops | SCA `AdaptiveAvgPool2d(1)` → ONNX **`GlobalAveragePool` ×36** | VERIFIED |

---

## 4. ONNX export results

| Item | Result | Status |
|------|--------|--------|
| Feasible? | **Yes** | VERIFIED |
| Script | `scripts/nafnet64-unimotion/export_nafnet64.py` | — |
| Opset | **17** | VERIFIED |
| Size | **272,001,137** bytes (~259 MiB) | VERIFIED |
| Ops | Conv, Add/Mul, ReduceMean/LayerNorm-style, DepthToSpace, **GlobalAveragePool**, … — no custom domains | VERIFIED |
| Unsupported for WASM | None observed in smoke | VERIFIED |
| Production models | Unchanged | VERIFIED |

---

## 5. PyTorch / ONNX parity

Thresholds (same order as w32 Stage 5.2A): **max abs ≤ 1e-4**, **mean abs ≤ 1e-5**.

| Shape | max \|Δ\| | mean \|Δ\| | Pass |
|-------|----------:|-----------:|:----:|
| 64×64 | 1.43e-6 | 1.43e-7 | ✓ |
| 128×128 | 1.43e-6 | 1.47e-7 | ✓ |
| 256×256 | 2.62e-6 | 2.74e-7 | ✓ |
| 256×384 | 2.74e-6 | 2.22e-7 | ✓ |
| 255×255 (odd) | 1.67e-6 | 1.84e-7 | ✓ |
| 192×320 | 2.62e-6 | 1.92e-7 | ✓ |
| 63×97 | 2.62e-6 | 3.17e-7 | ✓ |

**all_pass = true** (`parity.json`). NaN/Inf: none. Output ranges on random inputs can leave `[0,1]` (residual model) — same class as w32.

---

## 6. ORT Web compatibility (1.31.1 WASM)

Isolated Node harness: `scripts/nafnet64-unimotion/wasm-smoke.mjs` → `wasm-smoke.json`.

| Metric | Value | Status |
|--------|-------|--------|
| Session create | ~**4269 ms** | VERIFIED |
| RSS before load | ~293 MB | VERIFIED |
| RSS after load | ~**976 MB** | VERIFIED |
| 128×128 infer | ~**3036 ms** | VERIFIED |
| 256×256 infer | ~**13413 ms** | VERIFIED |
| 384×384 infer | ~**26405 ms** | VERIFIED |
| 512×512 infer | ~**68248 ms** (~68 s) | VERIFIED |
| Peak RSS end | ~**1109 MB** | VERIFIED |
| Output finite | yes (all sizes) | VERIFIED |
| CDN / network | local `vendor/onnxruntime` only | VERIFIED |
| Production Worker | **not modified** | VERIFIED |

Browser DOM harness not repeated; Node WASM uses the same ORT Web 1.31.1 assets as Stage 5.2B (**PARTIALLY VERIFIED** for browser-specific UI chrome).

~1 minute at 512² is within the stage’s “about one minute OK if quality is substantially better” budget — but quality was **not** substantially better on motion photos (see §7).

---

## 7. Quality benchmark (small isolated set)

Method: identical blurred PNGs from `docs/research/nafnet-quality/`; desktop ORT CPU; both ONNX; clamp-to-`[0,1]` for PSNR/SSIM; visuals under `nafnet64-unimotion/quality/`.

**Metrics are approximate SSIM** (channel-mean formula) — directional only.

| Case | blur PSNR | w32 PSNR | Uni w64 PSNR | Δ (w64−w32) | Notes |
|------|----------:|---------:|-------------:|------------:|-------|
| photo_img1_motion | 25.46 | **29.30** | 28.49 | −0.81 | Both help; w32 better |
| photo_img100_motion | 25.51 | 28.70 | **28.95** | +0.25 | Near tie |
| realish_img104_shake | 24.36 | **33.59** | 23.03 | **−10.57** | Uni fails relative to w32 |
| realish_img104_moving | 26.13 | **33.57** | 22.95 | **−10.62** | Same |
| realish_img104_soft | 25.89 | **29.78** | 24.53 | −5.25 | Soft blur; Uni underperforms |
| synth_building_motion_L15_A30 | 16.00 | **20.64** | 16.64 | −4.00 | |
| synth_landscape_motion_L17_A135 | 31.21 | **35.60** | 31.97 | −3.63 | |
| synth_text_motion_L15_A30 | 14.09 | 13.27 | **14.25** | +0.98 | Both weak on text |
| synth_texture_gauss_s2.0 | 25.41 | **3.05** | **25.55** | **+22.50** | w32 catastrophe; Uni stable |
| synth_texture_motion_L15_A30 | 24.80 | **26.12** | 21.16 | −4.97 | |

Clip%: UniMotion stayed near-zero on the gaussian failure case; w32 hit ~98% clip. No UniMotion blow-up observed on this 10-case set (ranges mostly near `[0,1]`).

**Interpretation:** UniMotion multi-domain training does **not** beat GoPro-w32 on LumaTrace’s best motion successes; it may be **safer** on some out-of-domain blur types that currently trip w32 gates.

---

## 8. Performance vs hardware target

| Concern | Observation |
|---------|-------------|
| Ryzen 7 3700U WASM | 256² ~13 s; 384² ~26 s; 512² ~68 s (measured) |
| ~4 GB free RAM | Model alone drives Node RSS ≈1 GB; browser + Upscale + UI likely unsafe without aggressive unloading |
| vs w32 | w32 ONNX ~69 MB / 256² WASM ~4.6–4.9 s (Stage 5.2B) — Uni is slower and much larger |
| Tiling | Not implemented (per brief); SCA/GAP implies same class of tile≠full as Stage 5.2E |

---

## 9. Known limitations

1. **Not a quality upgrade** on strong camera-shake / motion proxies.  
2. **Large memory/disk** footprint vs w32.  
3. **GlobalAveragePool ×36** — large-image tiling still wrong without Local/window SCA.  
4. Decoder key remap required — exporters must not assume megvii key layout.  
5. License messaging inconsistent across deblurring.io vs HF (favor HF Apache-2.0 + NOTICE).  
6. TLC UniMotion variant (`dbis-NAFNet-UniMotionDeblur`) **not** parity-tested here.  
7. SSIM in this stage is approximate; LPIPS not run.  
8. Peak browser memory / concurrent Upscale **not** measured in Chrome.

---

## 10. Recommendation

| Option | Recommendation |
|--------|----------------|
| Replace production GoPro-w32 with UniMotion-w64 | **No** |
| Proceed to Stage 5.4B integration | **No** without new product decision |
| Keep as research artifact | **Yes** — useful as a **stability contrast** (gaussian catastrophe) and multi-domain reference |
| Better next steps if quality upgrade still desired | (1) GoPro-trained width64 / dbisf-NAFNet-64 with MIT lineage; (2) NAFNet Local / windowed SCA for large photos; (3) gated ensemble research (w32 primary + Uni only when w32 gates trip) — **new stage, not 5.4B** |

---

## Appendix — Commands / files

```text
docs/research/nafnet64-unimotion/weights/uniMotionDeblur.pth
docs/research/nafnet64-unimotion/nafnet64-unimotion-plain.onnx
docs/research/nafnet64-unimotion/parity.json
docs/research/nafnet64-unimotion/wasm-smoke.json
docs/research/nafnet64-unimotion/quality/compare.json
scripts/nafnet64-unimotion/export_nafnet64.py
scripts/nafnet64-unimotion/verify_parity.py
scripts/nafnet64-unimotion/wasm-smoke.mjs
scripts/nafnet64-unimotion/quality-compare.py
```

**Stop.** Stage 5.4B and production integration require separate approval.
