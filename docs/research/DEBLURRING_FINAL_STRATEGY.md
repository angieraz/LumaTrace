# Stage 5.4B — Comprehensive AI Deblurring Strategy for LumaTrace

**Date:** 2026-12-08  
**Nature:** Research synthesis. Production UI / Engine / NAFNet-w32 / gates / Upscale **unchanged**.  
**Evidence labels:** **MEASURED** (LumaTrace experiments) · **REPORTED** (papers/repos/cards) · **ESTIMATE** (reasoned, not run) · **NOT VERIFIED**

This document reuses Stages 5.1–5.4A. Expensive re-runs and new large downloads were avoided unless required for a license/identity check.

---

## Executive recommendation (unambiguous)

**Implement a Hybrid Pipeline (Variant C), phased, with a single production AI motion model.**

| Layer | Choice | Why |
|-------|--------|-----|
| **Production AI deblur (now)** | **NAFNet-GoPro-width32 only** | Only stack with MIT + self-export parity + WASM + Worker + gates + proven motion gains (**MEASURED**) |
| **Routing / analysis** | Classical **Blur Analyzer** (no new NN) | Cheap signals for UX + future routing; sharpness ≠ blur-type (**ESTIMATE** feasibility) |
| **Non-motion / unsafe AI outputs** | **Reject via gates** → optional classical path / skip AI | w32 destroys many Gaussian / near-sharp cases (**MEASURED**) |
| **Second AI (later, optional)** | Restormer **defocus** checkpoint (MIT) *after* isolated WASM/parity | Separate specialization; Softmax/WASM risk (**REPORTED**) |
| **Do not ship as primary** | UniMotion NAFNet-64, Ghost, MIMO+, RT-Focuser, UFPNet, LDeblur | Size, quality regression, license gaps, or missing artifacts |

**Do not** replace w32 with a “universal” larger model. **Do not** auto-switch neural models until the Blur Analyzer is validated against labeled blur types.

---

## 1. Model comparison (all candidates)

| Model | Specialty | License (code / weights) | ONNX / WASM | Size class | Tiling global-ops | LumaTrace status |
|-------|-----------|---------------------------|-------------|------------|-------------------|------------------|
| **NAFNet-GoPro-w32** | Motion (GoPro) | MIT / MIT+BasicSR | Self-export; WASM **MEASURED** | ~69 MB ONNX | SCA GAP — tile≠full **MEASURED** | **Production-ready path** |
| **UniMotion NAFNet-w64** | Multi-domain motion mix | Arch MIT; weights Apache-2.0 on HF (download.html inconsistent) | Self-export; WASM **MEASURED** | ~272 MB | GAP×36 | Research only — **not** upgrade |
| **Restormer motion** | Motion | MIT / MIT (**REPORTED**) | Community ONNX ~107 MB fp32 (**REPORTED**) | ~100 MB pth | Softmax MDTA — tile risk **REPORTED** | Fallback research |
| **Restormer defocus** | Defocus (DPDD-class) | MIT / MIT | Community ONNX ~55 MB fp16-w (**REPORTED**) | ~100 MB pth | Same | Best **defocus** research lead |
| **FSNet** | Multi-task incl. motion + defocus | MIT code (**REPORTED**) | No official ONNX **NOT VERIFIED** | Paper-heavy | Global/window avg pool in design (**REPORTED**) | Low priority |
| **FFTformer** | Motion (freq Transformer) | MIT (GitHub license API) | No official ONNX; FFT export risk **ESTIMATE** | Large | FFT / attention | Low priority for WASM |
| **UFPNet** | Blind motion (kernel prior) | **No LICENSE** in repo; dbis “no license stated” | Not for product | Large | Complex | **Blocked** |
| **LDeblur** (AEJ 2025) | Lightweight motion claim | **No public code/weights found** | — | Paper: lower FLOPs **REPORTED** | Unknown | **Unavailable** |
| **Ghost-DeblurGAN** | Marker motion | MIT code | No ONNX | ~6 MB | InstanceNorm | Rejected 5.3 |
| **MIMO-UNet+** | Motion | **No LICENSE** | Community No-LICENSE | ~16M params | Best tile architecture among light CNNs | Blocked legally |
| **RT-Focuser** | Edge motion | MIT | Official ONNX; WASM smoke **MEASURED** | ~12 MB | GAP×4 SE | Faster, weaker, same tile class |
| **MPRNet** | Motion | Academic / non-commercial | — | Large | — | Blocked commercially (5.1) |

**Rule applied:** paper PSNR is not fitness. Only rows with **MEASURED** LumaTrace WASM/parity enter the production column.

---

## 2. Comparison by blur type

### A. Motion blur (camera shake, object motion, directional, spatially varying)

| Finding | Evidence |
|---------|----------|
| Primary tool | NAFNet-GoPro-w32 | **MEASURED** 5.2C: stable motion often **+2…+9 dB**; photo/shake mean **+3.51 dB** (ex-catastrophe) |
| UniMotion-w64 | Often **worse** on LumaTrace’s best shake proxies (Δ vs w32 ≈ **−5…−10.6 dB**) | **MEASURED** 5.4A |
| Spatially varying | GoPro training helps; not a dedicated kernel-estimate path | **REPORTED** / **ESTIMATE** |
| Text under motion | Weak recovery | **MEASURED** 5.2C |

### B. Gaussian blur (mild / strong / +noise)

| Finding | Evidence |
|---------|----------|
| w32 mean ΔPSNR strongly negative; mid/high σ often **catastrophic** | **MEASURED** 5.2C |
| UniMotion stayed bounded on `synth_texture_gauss_s2.0` where w32 blew up | **MEASURED** 5.4A |
| Product implication | Prefer **gates + refuse** over forcing w32; optional classical Wiener / skip — **not** Unsharp-as-deblur | **ESTIMATE** for Wiener efficacy |
| Dedicated Gaussian AI | Not required for v1 if gates cover disasters | Strategy |

### C. Defocus (circular / non-uniform / background)

| Finding | Evidence |
|---------|----------|
| w32 not trained for DPDD; defocus subset mixed/weak | **MEASURED** 5.2C (defocus mean ΔPSNR slightly negative) |
| Restormer ships **single_image_defocus_deblurring.pth** (MIT) | **REPORTED** |
| FSNet reports DPDD single ~26.22 PSNR | **REPORTED** (not comparable to GoPro protocol) |
| LumaTrace production defocus AI | **None yet** — next research after Restormer WASM | Strategy |

### D. Mixed blur (motion+Gaussian, blur+noise, motion+defocus, +JPEG)

| Finding | Evidence |
|---------|----------|
| No dedicated mixed protocol in LumaTrace | **NOT VERIFIED** |
| Safest product behavior | Analyzer “uncertain” → **gates-first** single attempt with w32 **or** skip AI | **ESTIMATE** |
| UniMotion multi-domain training did **not** beat w32 on LumaTrace motion proxies | **MEASURED** |

---

## 3. Quality table (reuse — do not cross-protocol compare)

### LumaTrace **MEASURED** (same harness where noted)

| Model | Set | Highlight | Catastrophes / rejects |
|-------|-----|-----------|------------------------|
| NAFNet-w32 | 81 GT cases @256² WASM | Motion stable mean ΔPSNR **+2.11** (ex-catastrophe); overall mean pulled to **−1.87** | ~**10/81** blow-ups; gates reject high clipPct / maxAbs |
| NAFNet-w32 vs Uni-w64 | 10 curated cases CPU ORT | w32 wins most motion; Uni wins gaussian blow-up case | Uni no blow-up in that 10-set |

### **REPORTED** (different papers/protocols — **not** equivalent)

| Model | Dataset (paper) | PSNR (reported) |
|-------|-----------------|-----------------|
| NAFNet-GoPro-w32 | GoPro | ~32.87 |
| NAFNet-GoPro-w64 | GoPro | ~33.71 |
| UniMotion NAFNet-64 | GoPro (dbis) | 32.36 |
| Restormer motion | GoPro | ~32.9 class |
| FSNet | GoPro | 33.29 |
| FFTformer | RealBlur etc. | SOTA-era claims |
| LDeblur | GoPro | 33.21 / 0.963 |
| RT-Focuser | GoPro | 30.67 |

---

## 4. Performance table

### **MEASURED** on Ryzen-class / ORT Web 1.31.1 WASM (or noted)

| Model | Load | 128² | 256² | 384² | 512² | RSS / notes |
|-------|------|------|------|------|------|-------------|
| NAFNet-w32 | ~3.2 s | ~0.8 s | ~4.6–4.9 s | (limit) | not default | Production hard max **384²** |
| UniMotion-w64 | ~4.3 s | ~3.0 s | ~13.4 s | ~26.4 s | ~68 s | RSS ~**1.0–1.1 GB** after load |
| RT-Focuser fp16 | ~1.7 s | ~0.9 s | ~3.2 s | — | — | Smoke only; float16 path |

### Orientations (product)

| Wall time | Guidance |
|-----------|----------|
| ≤30 s | Desired for interactive restore |
| 30–60 s | Acceptable if quality clearly better |
| >60 s | Only with substantial quality gain — Uni 512² ~68 s **without** such gain |

**Node ≠ Chromium memory** and **CPU ≠ GPU** — treat WASM Node figures as planning signals (**MEASURED** Node; browser RSS **NOT VERIFIED** for Uni).

---

## 5. Single / Specialized / Hybrid

### Variant A — Single universal model

| Pros | Cons |
|------|------|
| One session, simple UX | No MEASURED model wins all blur types |
| | UniMotion fails as “universal” vs w32 on motion |
| | Larger universals blow RAM budget |

**Verdict:** Reject as sole long-term architecture.

### Variant B — Specialized neural models (motion + defocus + …)

| Pros | Cons |
|------|------|
| Matches science (Restormer separate checkpoints) | Multiple ~50–100 MB models vs ~4 GB free + Upscale |
| | Auto-routing without validated analyzer → wrong model harm |
| | Each model needs parity, WASM, gates, Worker memory policy |

**Verdict:** Valid **research roadmap**, not v1 shipping shape.

### Variant C — Hybrid: Analyzer → method → AI or classical → Gates

| Pros | Cons |
|------|------|
| Matches **MEASURED** failure modes (Gaussian / near-sharp) | Analyzer can mislabel; must be soft (suggest, not force) |
| Reuses proven w32 + gates | Classical deconvolution limited without good kernel |
| Room to add Restormer defocus later | More product logic than A |

**Verdict: Recommended.**

---

## 6. Blur Analyzer research

### Goal signals

Motion probability · Defocus probability · Gaussian-like probability · Severity · Noise · Edge degradation.

### Classical toolkit (no large NN) — **ESTIMATE** feasible in JS/WASM/OpenCV already in stack

| Method | Role | Caveat |
|--------|------|--------|
| Variance of Laplacian / Tenengrad | Severity / “is soft?” | **Not** blur-type ID |
| Directional gradient anisotropy | Motion directionality hint | Fails on isotropic / textureless |
| Spectrum mid/high energy ratios | Softness / low-pass hint | Confounds noise, resize, JPEG |
| Edge spread / gradient magnitude histograms | Defocus vs motion soft cue | Needs calibration set |
| Simple kernel estimation (radon / cepstrum) | Strong motion lines | Fragile; expensive if naive |

### Neural blur classifiers

| Option | Stance |
|--------|--------|
| Extra classifier NN | **Defer** — license, size, false confidence |
| Using restoration model confidence | Gates already give instability signal (**MEASURED**) |

### Product rule

> Ordinary sharpness scores must **never** alone select a neural deblur model or claim “motion vs defocus.”

Analyzer outputs should be **diagnostic + soft routing hints** until validated on a labeled multi-type set (GoPro / DPDD / synthetic Gaussian) with confusion matrix — that validation is **future work** (**NOT VERIFIED** today).

---

## 7. Recommended architecture

```text
ImageFrame
  → Blur Analyzer (classical; soft labels + severity)
  → Policy:
       • near-sharp / low severity     → skip AI (or classical mild only)
       • motion-likely                 → NAFNet-GoPro-w32 Worker
       • gaussian-heavy / uncertain    → do not force w32; prefer skip or classical
       • defocus-likely (future)       → Restormer-defocus Worker (after verification)
  → Quality Gates (model-specific thresholds allowed; never weaker than w32 for w32)
  → Accept → clamp + alpha restore
     Reject → user-visible failure / fallback (no silent clamp garbage)
```

**Hard product limits (current):** untiled **384²** max for NAFNet; tiling remains off until Local/windowed SCA (**MEASURED** 5.2E).

---

## 8. Recommended model set

| Priority | Asset | Role |
|----------|-------|------|
| **P0 (now)** | Vendored NAFNet-GoPro-w32 + existing Worker + gates | Only production AI deblur |
| **P0 (now)** | Classical Blur Analyzer (new research→later impl) | Soft routing / UX |
| **P1 (later)** | Classical Wiener / frequency restore for mild isotropic blur | Optional non-AI path |
| **P2 (research)** | Restormer single-image **defocus** (MIT) | Specialized defocus if WASM/parity OK |
| **P2 (research)** | NAFNet **Local** / windowed SCA export | Unlock large photos without wrong tiles |
| **Parked** | UniMotion-w64 | Optional experiment for gate-fail Gaussian rescue — too heavy for default |
| **Rejected / blocked** | MIMO+ (no license), UFPNet (no license), MPRNet (non-commercial), LDeblur (no code), Ghost, RT as primary |

---

## 9. License constraints

| Cleared for product consideration | Blocked / unclear |
|-----------------------------------|-------------------|
| NAFNet MIT + NOTICE | MIMO-UNet+ — no LICENSE |
| Restormer MIT | UFPNet — no LICENSE |
| FSNet / FFTformer MIT **code** (weights: confirm per release) | MPRNet Academic non-commercial |
| RT-Focuser MIT | LDeblur — no public weights |
| UniMotion weights Apache-2.0 on HF **with caveat** (download.html mismatch; DeepRFTv3 code unlicensed) | Third-party ONNX without parity |

Never assume Megvii MIT covers third-party fine-tunes.

---

## 10. Risks and known limits

1. **w32 Gaussian / near-sharp disasters** — gates mandatory (**MEASURED**).  
2. **SCA tiling** — not production (**MEASURED**).  
3. **384² cap** — UX limit until Local-SCA or safe analyzer crops.  
4. **Text / documents** — AI deblur weak (**MEASURED**).  
5. **RAM** — Uni + Upscale concurrent unsafe (**MEASURED** Uni RSS ~1 GB).  
6. **False analyzer confidence** — worst than no routing.  
7. **Restormer Softmax WASM cost** — unproven on LumaTrace hardware (**NOT VERIFIED**).  
8. **Hallucinated detail / halos** — gates ≠ perceptual quality (**documented** 5.2D).  
9. **Do not weaken w32 Gate B** (clipPct / maxAbs) for prettier averages.

### Quality gates reuse

| Gate | Reuse |
|------|-------|
| A finite / NaN-Inf | **All** neural models |
| B clipPct / maxAbs | Keep w32 thresholds for w32; **recalibrate** per model from its own failure set |
| C residual diagnostics | Diagnostic-only until calibrated |
| Contrast / halo heuristics | Future analyzer / Gate D research — **NOT VERIFIED** |

---

## 11. Future implementation plan (for approval)

### Stage proposal order (not started)

1. **5.5 — Blur Analyzer (classical) research + isolated harness**  
   Confusion matrix on labeled motion / gaussian / defocus / sharp; no Engine registration.  
2. **5.6 — Hybrid policy behind feature flag (no UI card required initially)**  
   Wire soft routing + skip-AI; keep single w32 Worker.  
3. **5.7 — Classical isotropic restore experiment** (Wiener / frequency) vs gates-reject UX.  
4. **5.8 — Restormer defocus acquisition / ONNX / WASM / parity** (isolated).  
5. **5.9 — NAFNet Local / windowed SCA** for large images.  
6. Only then consider multi-model Worker memory budgeting vs Upscale.

### Explicit non-goals now

- Replacing w32 with UniMotion or Restormer motion.  
- Auto multi-model switching without analyzer validation.  
- Raising 384² via naive tiling.  
- Shipping UFPNet / MIMO+ / LDeblur.

---

## Final one-line strategy

**LumaTrace should ship a hybrid deblurring strategy: classical Blur Analyzer + NAFNet-GoPro-width32 for motion-likely cases + strict quality gates + refuse/fallback elsewhere — and treat Restormer-defocus and Local-NAFNet as the next research bets, not as immediate replacements.**

---

## Source index

| Document | Used for |
|----------|----------|
| `AI_DEBLURRING_RESEARCH.md` | 5.1 candidates / licenses |
| `NAFNET_MODEL_VERIFICATION.md` | w32 provenance |
| `NAFNET_WASM_VERIFICATION.md` | w32 timings |
| `NAFNET_QUALITY_BENCHMARK.md` | blur-type quality / catastrophes |
| `NAFNET_SAFE_WORKER_INTEGRATION.md` | gates / limits |
| `NAFNET_TILED_INFERENCE_BENCHMARK.md` | tiling reject |
| `DEBLURRING_MODEL_COMPARISON.md` | Ghost / MIMO / RT |
| `NAFNET64_UNIMOTION_VERIFICATION.md` | UniMotion MEASURED |
| Upstream: swz30/Restormer, c-yn/FSNet, kkkls/FFTformer, Fangzhenxuan/UFPDeblur, deblurring.io / Illaitar dbis cards | licenses / claims |

**Stop.** Await approval before any implementation stage.
