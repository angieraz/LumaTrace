# Stage 5.3 — Comparative Deblurring Model Research

**Date:** 2026-12-08  
**Scope:** Ghost-DeblurGAN, MIMO-UNet+, RT-Focuser vs NAFNet-GoPro-width32 for LumaTrace.  
**Out of scope:** Frontend, UI, engine registration, pipeline, Upscale, OpenCV methods, NAFNet production adapter/Worker, Auto/Balanced, Stage 5.4.

Evidence labels used below:

| Label | Meaning |
|-------|---------|
| **VERIFIED** | Confirmed experimentally in this stage or prior LumaTrace stages |
| **PARTIALLY VERIFIED** | Inspected partially (source/graph/smoke) without full product-parity suite |
| **RESEARCH ONLY** | From papers, READMEs, or upstream docs; not re-run here |
| **NOT VERIFIED** | No confirmation in this stage |

---

## 1. Executive Summary

None of the three Stage 5.3 candidates is ready to replace NAFNet-GoPro-width32 as LumaTrace’s next production deblur model.

| Candidate | Verdict for LumaTrace |
|-----------|------------------------|
| **Ghost-DeblurGAN** | **Reject for integration.** Compact (~6.4 MB weights) but InstanceNorm / HIN makes tiled inference statistic-dependent; no official ONNX; GoPro PSNR below NAFNet (**RESEARCH ONLY**); marker-oriented training. |
| **MIMO-UNet+** | **Architecturally promising, legally blocked.** Fully convolutional multi-scale U-Net with **no** `AdaptiveAvgPool2d` / SE / Transformer in official source (**PARTIALLY VERIFIED** via source read). Competitive GoPro quality (**RESEARCH ONLY**). **No LICENSE** in the official repo; open unanswered license issues (#19, #38). PINTO zoo marks MIMO as **No-LICENSE**. Do not vendor. |
| **RT-Focuser** | **Reject as NAFNet replacement.** MIT + official ONNX + ORT Web WASM smoke **VERIFIED**, but MLIA embeds **4× `GlobalAveragePool`** (SE) — same tiling class of failure as NAFNet SCA. Reported GoPro PSNR **30.67** vs NAFNet width32 **~32.87** (**RESEARCH ONLY**). Faster/smaller, not better for large-photo stability. |

**Recommended stance:** Keep **NAFNet-GoPro-width32** with existing quality gates and **384² hard limit** (tiling remains unsuitable). Do **not** start Stage 5.4 integration of Ghost / MIMO / RT-Focuser.

**Suggested next research (not started):** (A) obtain an explicit commercial-friendly license for MIMO-UNet+ *or* find another fully-conv deblur without global pool under MIT/Apache; (B) evaluate NAFNet `Local` / windowed-SCA exports for tile≈full; (C) Restormer only as a quality fallback with Softmax-attention risk already noted in Stage 5.1.

---

## 2. Per-model analysis

### 2.A Ghost-DeblurGAN

| Item | Finding | Status |
|------|---------|--------|
| Official repo | https://github.com/York-SDCNLab/Ghost-DeblurGAN | RESEARCH ONLY |
| Paper | IROS 2022, fiducial-marker motion deblur | RESEARCH ONLY |
| Architecture | FPN + GhostNet + Ghost modules + **Half Instance Normalization (HIN)** (`HINet` → `nn.InstanceNorm2d` on half channels) | PARTIALLY VERIFIED (source) |
| Fully convolutional? | Encoder/decoder are conv/Ghost; **not** “pure local CNN” because InstanceNorm aggregates over full HxW of the current tensor | PARTIALLY VERIFIED |
| Global ops | `InstanceNorm2d` in `HINet` (`models/fpn_ghostnet.py`); config `norm_layer: hin` | PARTIALLY VERIFIED |
| Transformers / Softmax attention | Not present in Ghost FPN path | PARTIALLY VERIFIED |
| Params / weight size | Official `fpn_ghostnet_gm_hin.h5` **6,372,087** bytes; FLOPs **20.51G** (README) | PARTIALLY VERIFIED (API size) / RESEARCH ONLY (FLOPs) |
| Dynamic sizes | `predict.py` pads H/W to multiples of **32** | PARTIALLY VERIFIED |
| Preprocess | DeblurGANv2-style normalize; residual + clamp; inference forced **`model.train(True)`** so norm layers use batch/instance stats | PARTIALLY VERIFIED |
| ONNX | No official ONNX found | NOT VERIFIED / absent |
| Tiling suitability | InstanceNorm stats change per tile → full≠tiled expected | RESEARCH ONLY (architecture argument; no tile experiment) |
| Domain | Strong focus on YorkTag / AprilTag detection; GoPro scratch weights available | RESEARCH ONLY |

**Key source ops (tiling risk):**

1. `HINet.forward` — `self.instance_norm(x_i)` over spatial extent of input → **operation:** `InstanceNorm2d`; **impact:** channel mean/var of each tile ≠ full frame.  
2. `Predictor.__init__` — `self.model.train(True)` — train-mode norms amplify input-dependent stats.  
3. Pad-to-32 — border padding differs if tiles vs full frame are padded independently.

Do **not** treat the small `.h5` as fitness for LumaTrace.

### 2.B MIMO-UNet+

| Item | Finding | Status |
|------|---------|--------|
| Official repo | https://github.com/chosj95/MIMO-UNet | RESEARCH ONLY |
| Paper | ICCV 2021, arXiv:2108.05054 | RESEARCH ONLY |
| Architecture | Multi-input multi-output U-Net: `EBlock`/`DBlock` ResBlocks, `AFF`, `FAM`, `SCM`, bilinear/nearest-scale `F.interpolate`, optional `Dropout2d` in Plus | PARTIALLY VERIFIED (source) |
| Fully convolutional? | **Yes** — `Conv2d` / `ConvTranspose2d` / interpolate / elementwise; `BasicConv` BN only if `norm=True` (default **False**) | PARTIALLY VERIFIED |
| AdaptiveAvgPool / SE / Transformer | **None** in `models/MIMOUNet.py` + `layers.py` | PARTIALLY VERIFIED |
| Global image stats? | No GAP. Multi-scale inputs are downsampled copies of the **same** tensor fed to the net — for a tile, that means the tile’s own pyramid, not a distant full-image statistic | PARTIALLY VERIFIED |
| Params | ~16.1M for MIMO-UNet (RT-Focuser README comparison table) | RESEARCH ONLY |
| GoPro (paper) | MIMO-UNet **31.73** / MIMO-UNet+ **32.45** / ++ **32.68** PSNR | RESEARCH ONLY |
| Memory | Multi-scale feature maps + deep Res stacks (`num_res=20` for Plus) → heavier than RT; lighter than Restormer-class attention | RESEARCH ONLY |
| Dynamic H/W | Stride-2 pyramid assumes even dims through scales; practical pad-to-even / pad-to-8+ needed (exact pad policy **NOT VERIFIED**) | NOT VERIFIED |
| Official ONNX | None | NOT VERIFIED / absent |
| Community ONNX | PINTO `232_MIMO-UNet` (often static shapes); zoo remark **No-LICENSE** | RESEARCH ONLY |
| Weights | Google Drive: `166sufeHcdDTgXHNbCRzTC4T6DzuflB5m` (MIMO-UNet+) | RESEARCH ONLY |
| License | **No LICENSE file**; issues [#19](https://github.com/chosj95/MIMO-UNet/issues/19) (2022) and [#38](https://github.com/chosj95/MIMO-UNet/issues/38) (2024) open, **no author reply** | VERIFIED (absence + open issues) |
| Tiling | Architecturally the **best** of the three for independent tiles + overlap (seam = receptive-field / border effect, not GAP). Full-frame vs tiled **not measured** here | RESEARCH ONLY |

**Why not download weights this stage:** unclear redistribution rights for a product; Stage 5.3 forbids large downloads without origin/license/usefulness clearance.

### 2.C RT-Focuser (control)

| Item | Finding | Status |
|------|---------|--------|
| Official repo | https://github.com/ReaganWu/RT-Focuser | RESEARCH ONLY |
| Paper | ICTA 2025 / arXiv:2512.21975 | RESEARCH ONLY |
| Architecture | LD blocks + **MLIA** (multi-level fusion + **SE**) + X-Fuse decoder; optional SPPF variant file exists | PARTIALLY VERIFIED (source) |
| Fully convolutional? | Mostly conv/depthwise, **but** SE uses global pool | PARTIALLY VERIFIED |
| Global ops | `MLIA.channel_attention`: `nn.AdaptiveAvgPool2d(1)` → 1×1 convs → `Sigmoid`; **four** MLIA modules (`Msf_8/4/2/1`) | PARTIALLY VERIFIED |
| ONNX graph confirmation | **4× `GlobalAveragePool`** named under `/Msf_*/channel_attention/...` | **VERIFIED** |
| Params | **5.85M**, 15.76 GMACs (README) | RESEARCH ONLY |
| GoPro | PSNR **30.67**, SSIM **0.9005** (README table) | RESEARCH ONLY |
| Weights | `Pretrained_Weights/GoPro_RT_Focuser_Standard_256.pth` (~23.9 MB); hybrid ONNX variants | PARTIALLY VERIFIED (API sizes) |
| ONNX used here | `rt_focuser_wint8_afp16.onnx` **11,955,498** bytes | **VERIFIED** |
| SHA-256 | `1943fa1f7dca041583d237ba66e7c89a272d3582b87f1b71dd143e84ff993d0e` | **VERIFIED** |
| Opset | **13**; producer PyTorch 2.2.1 | **VERIFIED** |
| I/O | `input` / `output`; **float16**; NCHW; dynamic `batch_size,height,width`; 3 channels | **VERIFIED** |
| Normalization | `[0,1]` RGB (`Inference_Image_ONNX.py`) | PARTIALLY VERIFIED |
| Output | Sigmoid in Torch model → values ≈ `[0,1]` | PARTIALLY VERIFIED / smoke consistent |
| WASM | ORT Web **1.31.1** session create + 128/256 infer **VERIFIED** (isolated script) | **VERIFIED** |
| Torch↔ONNX parity | Not numerically checked against `.pth` | **NOT VERIFIED** |
| Tiling | GAP/SE ⇒ patch stats ≠ full-frame; experimental tile benchmark **not** run (architecture same class as NAFNet SCA) | RESEARCH ONLY |
| License | MIT (repo `LICENSE` + HF card `license:mit`) | PARTIALLY VERIFIED |
| Training size | GoPro crops **256×256**; CLI often resizes to 256 | RESEARCH ONLY |

---

## 3. Architecture comparison

| Question | Ghost-DeblurGAN | MIMO-UNet+ | RT-Focuser | NAFNet-GoPro-w32 (baseline) |
|----------|-----------------|------------|------------|-----------------------------|
| Fully conv (no transformers)? | Mostly + HIN | **Yes** | Mostly + SE | Mostly + SCA |
| `AdaptiveAvgPool` / GAP? | No (InstanceNorm instead) | **No** | **Yes (MLIA SE ×4)** | **Yes (SCA)** |
| Softmax / Transformer? | No | No | No | No |
| Pixel depends beyond local RF? | Yes via InstanceNorm stats | Only via RF / multi-scale of fed tensor | Yes via channel GAP | Yes via SCA GAP |
| Independent tiles OK? | No (IN) | Likely with overlap | No (GAP) | No (GAP) — **VERIFIED** Stage 5.2E |
| Overlap can “fix” global ops? | No | N/A (no GAP) | No | No — overlap reduced but did not eliminate Δ |

---

## 4. Licenses and provenance

| Model | Code license | Weights license | Authorship / source | Commercial fit |
|-------|--------------|-----------------|---------------------|----------------|
| Ghost-DeblurGAN | **MIT** (`LICENSE`, York-SDCNLab) | Not separately stated; weights in-repo under same project | Liu et al.; fork of DeblurGANv2 | Code OK; still confirm attribution + GhostNet/DeblurGANv2 notices if used | 
| MIMO-UNet+ | **Unspecified** (no LICENSE) | Unspecified; Drive `.pkl` | Cho et al. | **Do not recommend** until authors grant terms |
| RT-Focuser | **MIT** | MIT-tagged on HF `ReaganWZY/RT-Focuser` | Wu et al. | Acceptable if attribution kept |
| NAFNet-w32 | **MIT** + BasicSR Apache notice | Official GoPro width32; self-export in LumaTrace | Megvii NAFNet | Already accepted Stage 5.2A |

**Provenance rule applied:** code license ≠ weights license. MIMO has neither clarified. Ghost and RT code are MIT; Ghost weights are in-repo but ONNX absent; RT ONNX is official repo/HF.

---

## 5. ONNX and LumaTrace compatibility

Target stack: **ORT Web 1.31.1**, WASM, dedicated Worker, local files, no CDN.

| Check | Ghost | MIMO-UNet+ | RT-Focuser | NAFNet-w32 |
|-------|-------|------------|------------|------------|
| Ready ONNX | No | Community only / No-LICENSE | Official hybrid ONNX | Self-export vendored |
| SHA-256 pinned | — | — | **VERIFIED** (see §2.C) | **VERIFIED** `4edd6e10…7936` |
| Opset | — | PINTO historically ~12 (**RESEARCH ONLY**) | **13 VERIFIED** | **17 VERIFIED** |
| Tensor names | — | Varies | `input`/`output` | `input`/`output` |
| Dtype | typically float32 train | float32 | **float16** I/O | float32 |
| Layout | NCHW expected | NCHW | NCHW | NCHW |
| Channels | 3 | 3 | 3 | 3 |
| Norm | ≈[-1,1] GAN style | typically [0,1] | [0,1] | [0,1] |
| Dynamic H/W | pad ×32 | Needs policy | Declared dynamic | Dynamic + pad ×16 host |
| WASM ops | N/A | Unknown without export | Common ops + GAP + Erf; **ran** | Ran Stage 5.2B |
| Parity vs Torch | N/A | N/A | **NOT VERIFIED** | **VERIFIED** 5.2A |

**RT WASM smoke (VERIFIED):** `scripts/deblur-compare/rt-focuser-wasm-smoke.mjs` → `docs/research/deblur-compare/rt_wasm_smoke.json`  
Load ~**1738 ms**; 128² ~**910 ms**; 256² ~**3206 ms** (Node, `numThreads=1`, SIMD). Requires float16 feeds.

**Ghost / MIMO:** no trustworthy LumaTrace-compatible ONNX with clear license → quality/tile WASM suites **not** run.

---

## 6. Quality comparison

### 6.1 Head-to-head experiments this stage

**Not run** for Ghost or MIMO (no cleared ONNX / license).  
**Not run** as a full PSNR/SSIM/LPIPS suite for RT (would need shared dataset + Torch parity + gates); only random-tensor WASM/CPU smokes.

Status for §6 metrics across candidates: **NOT VERIFIED** (new models) except NAFNet baseline below.

### 6.2 Reported / prior baseline (do not treat as this-stage measurement)

| Model | GoPro PSNR | Source |
|-------|------------|--------|
| Ghost-DeblurGAN | 28.79 / SSIM 0.920 | Ghost README |
| MIMO-UNet+ | 32.45 / 0.957 | MIMO README |
| RT-Focuser | 30.67 / 0.9005 | RT README |
| NAFNet-GoPro-w32 | ~32.87 | Stage 5.1 / NAFNet docs |

### 6.3 NAFNet LumaTrace quality (Stage 5.2C) — baseline

**PARTIALLY VERIFIED** on ORT WASM with pinned model:

- Motion photos: often **+2…+9 dB** when stable.  
- ~**10/81** referenced cases catastrophic blow-ups → gates required.  
- Near-sharp / Gaussian stress unsafe.  
- Mean ΔPSNR pulled negative by catastrophes.

No candidate here demonstrated **better stability** than NAFNet under the same LumaTrace harness.

---

## 7. Tiled inference

| Model | Experimental tile vs full | Architectural prediction |
|-------|---------------------------|--------------------------|
| Ghost | **NOT VERIFIED** | Fail / diverge — InstanceNorm |
| MIMO-UNet+ | **NOT VERIFIED** | Plausible with overlap 16–64 — no GAP; still measure seams |
| RT-Focuser | **NOT VERIFIED** | Fail / diverge — 4× GAP (same class as NAFNet) |
| NAFNet | **VERIFIED** 5.2E | max \|Δ\| ~0.05–0.22 float even with overlap; **not production** |

**Rule:** increasing overlap must not be used to paper over GAP/IN. NAFNet already proved overlap is insufficient for global pool.

---

## 8. Performance and memory

### 8.1 Measured this stage

| Runtime | Model | Size | Load | 128² | 256² | 512² |
|---------|-------|------|------|------|------|------|
| ORT Web 1.31.1 WASM | RT-Focuser fp16 ONNX | 11.4 MB | ~1738 ms | ~910 ms | ~3206 ms | not run |
| Desktop ORT CPU | same | 11.4 MB | — | ~348 ms | ~1571 ms | ~5754 ms |

Peak RAM / 1 MP wall time: **NOT VERIFIED** (no instrumented browser memory run).

### 8.2 NAFNet baseline (Stage 5.2B, VERIFIED)

| Size | Infer (WASM, 1 thread) |
|------|------------------------|
| 128² | ~778–810 ms |
| 256² | ~4616–4938 ms |
| Session create | ~3220 ms |
| ONNX | ~69 MB |

RT is **faster and smaller** than NAFNet on smoke sizes, but quality ceiling and tiling class do not justify replacing NAFNet.

Ghost/MIMO WASM timings: **NOT VERIFIED**.

---

## 9. Comparison with NAFNet

| Criterion | Ghost | MIMO+ | RT-Focuser | NAFNet-w32 (current) |
|-----------|-------|-------|------------|----------------------|
| License clear for product | Partial | **No** | Yes | Yes |
| Proven ONNX in LumaTrace | No | No | Smoke only | Yes |
| WASM proven | No | No | Smoke | Yes |
| Quality vs NAFNet (reported) | Worse | Similar-ish | Worse | Baseline |
| Stability gates | Unknown | Unknown | Unknown | Present |
| Large-photo tiling | Bad (IN) | Best arch. | Bad (GAP) | Bad (GAP) **measured** |
| Beats NAFNet for LumaTrace? | No | Blocked | No | — |

**Conclusion:** Candidates do **not** surpass NAFNet on the combination of license + provenance + WASM proof + large-image correctness. MIMO+ could beat NAFNet on **tiling architecture alone** if licensing were fixed and ONNX parity were proven — that remains future work.

---

## 10. Pros / cons table

| | Pros | Cons |
|-|------|------|
| **Ghost** | Small weights; MIT code; real-time robotics focus | HIN/IN; train-mode GAN; no ONNX; lower GoPro; marker-centric |
| **MIMO+** | No GAP; strong paper quality; natural tile candidate | **No license**; multi-scale memory; no official ONNX; export+parity unpaid debt |
| **RT** | MIT; official ONNX; WASM runs; small/fast | GAP×4; lower GoPro; float16 host complexity; parity unproven; tiling unsuitable |
| **NAFNet** | Vendored, parity, WASM, gates, MIT | SCA tiling fail; catastrophes; large ONNX; 384² limit |

---

## 11. Known risks

1. **License liability (MIMO)** — shipping without terms is unacceptable.  
2. **False fitness from small files (Ghost)** — size ≠ quality or tile-safety.  
3. **Global ops (RT, NAFNet, Ghost IN)** — tiled large photos remain incorrect without architectural change.  
4. **Unverified community ONNX** — PINTO MIMO marked No-LICENSE; parity unknown.  
5. **RT float16** — Worker/adapters today are float32-oriented; needs careful tensor path if ever adopted.  
6. **Quality regressions on sharp photos** — only NAFNet measured; others unknown.  
7. **Co-resident memory** with Real-ESRGAN — still unbudgeted for any second large deblur model.

---

## 12. Recommendation for next stage

### Decision

**Do not select Ghost-DeblurGAN, MIMO-UNet+, or RT-Focuser for Stage 5.4 product integration.**

**Keep NAFNet-GoPro-width32** as the only production-adjacent AI deblur path (gated, size-capped).

### If further research is authorized (separate stage)

1. **License outreach / alternative:** resolve MIMO-UNet+ licensing *or* pick another GAP-free MIT/Apache CNN deblur.  
2. **Only after license OK:** self-export MIMO+ ONNX (opset ≤17), SHA-256, Torch parity, WASM smoke, then **full-frame vs tiled** on the NAFNet quality set.  
3. **Parallel:** NAFNet Local / windowed SCA research to unlock large photos without abandoning the verified weight lineage.  
4. Treat RT-Focuser as a **speed control** only if product ever needs ≤256-class edge demos — not as a large-photo solution.

### Stage 5.3 completion checklist

- [x] All three candidates researched  
- [x] Architectural limits identified (with concrete ops)  
- [x] Licenses / provenance checked  
- [x] ONNX / ORT Web compatibility assessed  
- [x] Available cleared artifact (RT) smoke-tested; others withheld with reason  
- [x] Tiling assessed experimentally (NAFNet prior) or marked unverified with architecture rationale  
- [x] Compared to NAFNet  
- [x] Single recommendation: **reject all three; keep NAFNet; next = license-clear GAP-free CNN or Local-NAFNet**

**Stop here. Do not begin Stage 5.4 without explicit approval.**

---

## Appendix — Sources

| Source | Use |
|--------|-----|
| `docs/research/AI_DEBLURRING_RESEARCH.md` | Stage 5.1 baseline |
| `docs/research/NAFNET_MODEL_VERIFICATION.md` | NAFNet provenance |
| `docs/research/NAFNET_WASM_VERIFICATION.md` | WASM timings |
| `docs/research/NAFNET_QUALITY_BENCHMARK.md` | Quality / catastrophes |
| `docs/research/NAFNET_SAFE_WORKER_INTEGRATION.md` | Gates / limits |
| `docs/research/NAFNET_TILED_INFERENCE_BENCHMARK.md` | Tile ≠ full |
| Ghost `models/fpn_ghostnet.py`, `predict.py`, `LICENSE`, README | Architecture / MIT / weights |
| MIMO `models/MIMOUNet.py`, `layers.py`, README, issues #19/#38 | Architecture / license gap |
| PINTO zoo entry 232 remark No-LICENSE | Redistribution caution |
| RT `model/rt_focuser_model.py`, `LICENSE`, README, HF card | Architecture / MIT |
| `docs/research/deblur-compare/*` | RT ONNX SHA + smoke JSON |
| `scripts/deblur-compare/rt-focuser-wasm-smoke.mjs` | Isolated WASM harness |
