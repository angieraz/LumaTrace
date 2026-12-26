# LumaTrace Stage 5.1 — AI Deblurring Research & Feasibility Audit

**Status:** Research only. No models downloaded, no source/UI changes, no dependency installs in this stage.  
**Date:** 2026-12-08  
**Goal:** Select a genuine neural image-restoration (deblurring) path for LumaTrace — not another Unsharp Mask / contrast substitute.

Evidence labels:

- **Verified** — confirmed from the current LumaTrace repository or primary upstream pages fetched during this stage.
- **Reported** — stated by upstream papers/repos, exporters, or model cards; not re-downloaded or re-hashed here.
- **Estimate** — reasoned projection from Verified LumaTrace Real-ESRGAN timings and Reported model sizes; not measured on this machine for deblur models.
- **Unknown** — not determined; must not be treated as proven.

---

## 1. Executive summary

LumaTrace already has a working local AI path for Real-ESRGAN ×4 (ORT Web **1.31.1** WASM, dedicated Worker, tiled inference, registry method `ai-upscale-x4`). Classical Unsharp Mask is explicitly **sharpening**, not deconvolution (**Verified**, Stage 3.4 / UI copy).

This audit compares Restormer, MPRNet, NAFNet, and notes lighter alternatives (MIMO-UNet, RT-Focuser).

**Recommended primary candidate for Stage 5.2 experiments:**  
**NAFNet — GoPro width32** (single-image motion deblurring).

**Why:** genuine restoration task; strong GoPro numbers (**Reported**); **MIT** license on the official Megvii repo; fully convolutional (no Softmax attention); same-resolution I/O that fits the existing ImageFrame / Worker / tiling patterns; community and OpenCV ONNX exports exist at opset 17 (**Reported**).

**Why not the others as first choice:**

| Candidate | Blocker / risk |
|-----------|----------------|
| **MPRNet** | Official weights use an **Academic Public License** — non-commercial only (**Verified** LICENSE.md). Poor fit for a redistributable product path. |
| **Restormer** | MIT and high quality, but MDTA uses Softmax attention + custom LayerNorm; WASM cost and tile semantics are riskier; ONNX ~55–107 MB depending on export (**Reported**). Keep as quality fallback after NAFNet WASM smoke. |
| **NAFNet width64 / REDS** | ~68M params; ONNX ~270–275 MB (**Reported**) — too heavy for ~4 GB free RAM + concurrent Upscale assets. |
| **MIMO-UNet / RT-Focuser** | Interesting lighter options; less provenance diligence in this stage; RT-Focuser is newer/edge-oriented (**Reported**) and needs a separate license/parity audit before adoption. |

**Verdict: READY WITH RISKS** — a clear implementation path exists, but Stage 5.2 must still **export or verify** an ONNX artifact (SHA-256, opset, operator set, PyTorch parity) and **measure** WASM timing/memory before UI integration. No deblur ONNX is vendored or proven in this repository yet.

---

## 2. Existing LumaTrace infrastructure (Verified)

Inspected for this stage:

| Asset | Role for AI Deblur |
|-------|--------------------|
| `vendor/onnxruntime/` ORT **1.31.1** | Reuse WASM runtime locally (no CDN). |
| `core/adapters/onnx-runtime-adapter.js` | Today is **SR-specific** (singleton session for `realesr-general-x4v3`). Deblur needs a **separate session** (or a generalized multi-model host) so Upscale is not broken. |
| `core/adapters/super-resolution-*.js` + tiling | Patterns to mirror (NCHW `[0,1]` RGB, alpha separate, overlap halo tiling) — **do not modify** Upscale code. |
| `core/workers/super-resolution*.js` | Protocol INIT/UPSCALE/CANCEL/PROGRESS/SUCCESS/ERROR is a template; prefer a **dedicated deblur Worker** with the same shape. |
| `core/methods/super-resolution.js` + engine/pipeline | Async `sourceOnly` + `runUiEnhancementAsync` + AbortSignal + generation/stale protection are reusable patterns. |
| `core/methods/unsharp-mask.js` | Remains classical sharpening; AI Deblur must be a **separate** method. |
| Hardware baseline (project context) | Ryzen 7 3700U, ~14 GB RAM, ~4 GB free historically, Chrome, WASM CPU. |

**Verified Upscale performance anchors** (same machine class / ORT WASM single-thread, from Stages 4.2B–4.2E):

| Input | Measured (approx.) |
|-------|--------------------|
| Real-ESRGAN ×4, 256×256 | ~9–19 s inference |
| Real-ESRGAN ×4, 512×512 tiled | ~48–53 s total |
| Model file | ~4.87 MB ONNX, SHA-256 pinned |
| Browser main-thread gap during Worker | ≤ ~30 ms |

These numbers calibrate **Estimates** below; they are **not** deblur measurements.

---

## 3. Candidate comparison table

| | **Restormer** (motion / defocus) | **MPRNet** (deblur) | **NAFNet-GoPro-w32** | **NAFNet-REDS-w64** | **MIMO-UNet** (note) |
|--|----------------------------------|---------------------|----------------------|---------------------|----------------------|
| Architecture | Transformer (MDTA + GDFN) | Multi-stage progressive CNN | Nonlinear Activation Free U-Net | Same family, wider | Multi-in/out U-Net |
| Purpose | Restoration incl. motion & defocus deblur | Deblur / derain / denoise | Single-image motion deblur | Video/JPEG-artifact deblur | Single-image deblur |
| Pretrained weights | Official GitHub releases (**Reported**) | Official GitHub (**Reported**) | Official GoPro width32 (**Reported**) | Official REDS width64 (**Reported**) | Official Google Drive (**Reported**) |
| Official license | **MIT** (**Verified** LICENSE.md) | **Academic Public License** — no commercial use (**Verified**) | **MIT** for NAFNet (**Verified** LICENSE) + Apache-2.0 BasicSR notice | Same | Check repo (typically research; audit required) |
| GoPro PSNR (**Reported**) | ~32.9 (motion) | High (paper SOTA-era) | **32.87** (width32) / 33.71 (width64) | REDS-oriented | ~31.7–32.7 |
| Params (**Reported**) | ~26.1M | Large multi-stage | **~16–17M** | ~68M | ~16.1M |
| ONNX availability | Community exports exist (opset 17, parity notes) (**Reported**) | Few trustworthy browser-oriented exports | OpenCV `deblurring_nafnet_2025may.onnx` ~**91.7 MB**; other opset-17 exports with dynamic H/W (**Reported**) | ~271–275 MB ONNX (**Reported**) | PINTO zoo / others (**Reported**) |
| Typical ONNX size | ~55 MB (fp16 weights) – ~107 MB (fp32) (**Reported**) | .pth ~80.5 MB; ONNX **Unknown** until export | fp32 order **~70–95 MB**; one fp16 ONNX **~76 MB** (**Reported**) | ~270+ MB (**Reported**) | Varies |
| I/O shape | Often fixed **512×512** tiles in browser demos; RGB `[0,1]` NCHW (**Reported**) | Patch training 256² (**Reported**) | Same res: `[1,3,H,W]` → `[1,3,H,W]`; H/W often multiple of **16** (**Reported**) | Same pattern | Multi-scale outs complicate host |
| Ops concern for WASM | Softmax attention, custom LayerNorm | CAB / attention-like blocks | Conv, LayerNorm, SimpleGate (mul); export may replace custom LN (**Reported**) | Same, heavier | Multi-scale heads |
| Redistribution | MIT-friendly with NOTICE | **Blocked / restricted** for commercial redistribution | MIT + NOTICE; verify export provenance | MIT but size risk | Audit required |
| Browser practicality | Medium | Low (license + size) | **Highest among strong restorers** | Low (RAM) | Medium |

**Additional note — RT-Focuser (~5.85M params):** promising edge model with ONNX tooling (**Reported**), but newer / less established than NAFNet for LumaTrace’s provenance standard. Eligible as a Stage 5.2 *optional* speed experiment **after** NAFNet baseline, not as the default research recommendation.

---

## 4. Recommended model and justification

### Primary: NAFNet-GoPro-width32

1. **Genuine deblurring** trained for motion blur (GoPro), not edge amplification.  
2. **License** compatible with local vendoring (MIT).  
3. **Architecture** is CNN/U-Net-like — closer to operators already proven under ORT WASM with Real-ESRGAN (Conv-heavy graphs) than Restormer’s Softmax attention.  
4. **Same-resolution** output simplifies Compare/Export (unlike ×4 Upscale).  
5. **Size** (~70–95 MB fp32 class, or ~76 MB reported fp16 ONNX) is large vs Real-ESRGAN (~5 MB) but far more plausible than REDS-width64 (~275 MB) on ~4 GB free RAM.  
6. **Tiling** is mathematically meaningful for a fully convolutional residual network (with experimentally chosen overlap), reusing LumaTrace’s halo-per-side convention.

### Official sources (do not download in 5.1)

| Item | Source |
|------|--------|
| Paper | Chen et al., *Simple Baselines for Image Restoration*, ECCV 2022 |
| Code + LICENSE | https://github.com/megvii-research/NAFNet |
| GoPro width32 weights | Upstream README Google Drive / 百度网盘 links for `NAFNet-GoPro-width32` |
| Reference ONNX (third-party) | OpenCV Zoo: https://huggingface.co/opencv/deblurring_nafnet (`deblurring_nafnet_2025may.onnx`, **Reported** size 91,736,251 bytes) |
| Export recipe (third-party) | e.g. rigaya `export_nafnet.py` — opset **17**, dynamic H/W, export-safe LayerNorm, clamp `[0,1]` (**Reported**) |

### Stage 5.2 must still prove

- Graph runs on **ORT Web 1.31.1 WASM** (not only desktop CPU ORT).  
- SHA-256 of the **exact** bytes LumaTrace vendors.  
- PyTorch ↔ ONNX parity on synthetic tiles.  
- Operator list contains no WASM-unsupported ops.

Until then, **do not claim the model works in LumaTrace**.

---

## 5. License analysis

| Model | Code/weights license | Product implication |
|-------|----------------------|---------------------|
| **NAFNet** | MIT (megvii-model) + Apache-2.0 BasicSR notice in LICENSE file (**Verified**) | Acceptable for local redistribution with NOTICE attribution. |
| **Restormer** | MIT (**Verified**) | Acceptable with NOTICE. |
| **MPRNet** | Academic Public License — **non-commercial only**; commercial requires contacting authors (**Verified**) | **Not recommended** as default LumaTrace method unless a separate commercial grant is obtained. |
| **OpenCV NAFNet ONNX pack** | States MIT for files in that HF directory (**Reported**) | Still verify it matches official GoPro width32 weights (provenance), not a silent architecture fork. |
| **Third-party ONNX rehosts** | Inherit upstream + exporter terms | Prefer **self-export** from official `.pth` with a reproducible script (mirror Real-ESRGAN Stage 4.2A). |

---

## 6. ONNX / ORT Web 1.31.1 compatibility assessment

| Topic | Assessment |
|-------|------------|
| Opset | Target **opset 17** to match Real-ESRGAN export discipline (**Verified** project practice). |
| EP | Start **WASM only** (same as Upscale; page is not crossOriginIsolated for threads). WebGPU optional later if vendored. |
| CDN | Forbidden — vendor under `vendor/models/…` + local ORT paths (**Verified** product rule). |
| NAFNet ops | Conv / depthwise / LayerNorm / elementwise / residual; exporters document replacing custom autograd LayerNorm (**Reported**). |
| Restormer ops | Softmax attention + rearrange-style ops — higher WASM risk (**Reported**). |
| Fixed vs dynamic shapes | Prefer dynamic H/W with **pad-to-multiple-of-16** (NAFNet internal requirement, **Reported**). |
| Session coexistence | **Do not** replace the Upscale singleton blindly. Use a **separate deblur session** sharing `ensureOrtRuntime` only. |

**Unknown until Stage 5.2 smoke:** exact ORT WASM operator acceptance for the chosen graph; peak RSS for 256² / 512²; whether fp16 weight storage with fp32 compute is safe (Restormer browser notes warned fp16 *compute* can be wrong — treat as risk for any fp16 path).

---

## 7. Hardware feasibility (Ryzen 7 3700U, WASM)

### Measured (Upscale anchors — Verified earlier)

- 256² Real-ESRGAN ×4 ≈ 9–19 s  
- 512² Real-ESRGAN ×4 tiled ≈ ~50 s  
- Free RAM historically ~4 GB — large models must stay lazy-loaded and releasable  

### Estimates for NAFNet-GoPro-w32 (not measured)

Assumptions: ~10–15× parameters vs Real-ESRGAN compact, but **same spatial size** I/O (no ×4 activation blow-up). Activation memory still large in U-Net bottleneck.

| Workload | Estimate | Confidence |
|----------|----------|------------|
| Model download/load into WASM | 5–30 s first time for ~80–95 MB | Low–medium |
| Inference 256×256 | **15–90 s** | Low (wide band) |
| Inference 512×512 (one tile) | **1–5 min** | Low |
| Full ~1 MP via tiles (e.g. 4–16 tiles) | **several minutes to tens of minutes** | Low |
| Peak working set | **0.5–2+ GB** with activations + ORT + browser | Low |

**Feasibility verdict:** WASM CPU inference is **realistic for small photos / tiles with strict limits** (e.g. ≤0.25–0.5 MP soft warn, ≤1 MP hard cap mirroring Upscale), and **not** realistic as an unrestricted full-resolution “instant” tool. Progress + cancel are mandatory.

Restormer 512² Softmax tiles are likely **slower and heavier** on the same CPU (**Estimate**).

---

## 8. Tiling strategy

### Is tiling valid?

| Model | Tiling validity |
|-------|-----------------|
| **NAFNet (CNN U-Net)** | **Yes, with caveats.** Fully convolutional + global residual → tile+overlap can approximate full-image inference if halo ≥ effective receptive needs. Must **measure** seam metrics like Stage 4.2D (max \|Δ\|, band MAE, visual seams). Pad H/W to multiples of 16. |
| **Restormer** | **Partially.** Attention is global **within the processed region**; tiling changes the mathematical result vs full-frame. Overlap + crop helps visually but will not match untiled reference as tightly as a pure CNN. Prefer fixed tile (e.g. 256 or 512) and blend/crop experiments. |
| **MPRNet** | Multi-stage; tiling possible but export + seam behavior more complex; license already disfavors it. |

### Proposed NAFNet tiling (design only)

Reuse Upscale conventions where possible:

- `tileSize` core edge (candidate start: **256**).  
- `overlap` = halo per side (candidate start: **32–64**; **must be chosen by experiment**, not assumed).  
- Write only core region to output; same-resolution mapping (scale = 1).  
- One tile in flight; cooperative cancel between tiles.  
- Alpha: leave unchanged or copy (deblur RGB only) — product decision; prefer **preserve source alpha** like Upscale’s opaque fast path / bilinear only if resizing (here scale 1 → copy alpha).

---

## 9. Quality evaluation plan (Stage 5.2+)

Must be reproducible; never claim certainty of recovering the original latent image.

### Datasets / inputs

1. **Synthetic motion blur** — linear kernel (length, angle) on sharp photos + mild noise.  
2. **Synthetic Gaussian blur** — σ sweep (defocus-like).  
3. **Public benchmarks with references** — GoPro / HIDE / RealBlur subsets (**Reported** community standards), if redistributable for testing.  
4. **Real user photos** — handshake, moving subjects, mild defocus (no reference).  

### Metrics

| Metric | When |
|--------|------|
| PSNR / SSIM | Only with known reference |
| Edge gradient / ringing inspection | Always |
| Hallucination check | Textures, faces, straight lines — look for invented detail |
| Failure modes | Oversharpening, color shift, tile seams, flat-region blotching |

### Baselines (honesty)

- Input blurry image  
- Unsharp Mask (existing LumaTrace) — expected to **look sharper** but not truly deblur  
- NAFNet (and optionally Restormer)  

### Reporting rule

UI and docs must say the method **estimates a sharper image** under the training distribution; it does **not** guarantee recovery of lost information.

---

## 10. Recommended LumaTrace architecture (design)

Do **not** implement in 5.1. Proposed shape for 5.2+:

```
vendor/models/nafnet-gopro-width32/   # ONNX + LICENSE + NOTICE + MODEL_CARD + export script
core/adapters/onnx-runtime-adapter.js # share ensureOrtRuntime only; add deblur session API OR new file
core/adapters/deblur-adapter.js       # RGBA↔NCHW, validate, run one tile/image
core/adapters/deblur-tiling.js        # planTiles scale=1, overlap experiments
core/workers/ai-deblur.worker.js      # dedicated Worker (mirror SR protocol)
core/workers/ai-deblur-client.js
core/methods/ai-deblur.js             # register ai-deblur; async; sourceOnly
```

### Integration rules

- Method id: `ai-deblur` (display: **AI Deblur** / Ukrainian copy later).  
- Category: `Deblurring` or `AI Restoration` — **not** merged into Unsharp Mask card.  
- **Not** in Auto / Balanced.  
- Progress: stages + tile counts + percent (same UX contract as Upscale).  
- Cancel: AbortSignal → cooperative between tiles; hard terminate fallback.  
- Memory: `releaseAiDeblur()` separate from `releaseSuperResolution()`.  
- Limits: start conservative (side ≤ 2048, pixels ≤ 1 MP) until measurements say otherwise.  
- Full-resolution export of the restored canvas (scale 1).

---

## 11. Implementation risks

| Risk | Severity | Mitigation |
|------|----------|------------|
| ONNX fails on ORT Web WASM | High | Opset 17 export; operator audit; tiny 64² smoke before UI |
| Custom LayerNorm / padding mismatch | High | Use export-safe LN; parity vs PyTorch; test non-multiple-of-16 sizes |
| Model too slow on 3700U | High | Tile + cancel; soft warn ≥0.25 MP; optional smaller tile |
| RAM pressure with Upscale+Deblur both loaded | Medium | Lazy load; release other model when switching; never keep two huge sessions unless measured |
| Tile seams | Medium | Overlap experiment protocol from Stage 4.2D |
| Third-party ONNX ≠ official weights | High | Prefer self-export; SHA-256 of `.pth` and `.onnx`; refuse unverified bytes |
| User expectation (“fix blur”) | Medium | Honest UI wording; side-by-side with Unsharp Mask |
| Restormer Softmax cost if used as fallback | Medium | Gate behind experimental flag |

---

## 12. Exact Stage 5.2 implementation plan

**Do not start automatically after this document.** When Stage 5.2 is explicitly requested:

### 5.2A — Provenance & ONNX preparation (no UI)

1. Download **official** `NAFNet-GoPro-width32` `.pth` only after user authorization; record SHA-256.  
2. Export ONNX with a checked-in script (opset 17, NCHW RGB `[0,1]`, dynamic H/W, documented pad/crop).  
3. Vendor under `vendor/models/nafnet-gopro-width32/` with LICENSE, NOTICE, MODEL_CARD.  
4. Verify graph loads in **ORT Web 1.31.1 WASM** (Node harness + isolated browser page).  
5. PyTorch ↔ ORT parity on fixed seeds (max abs / MAE thresholds written **before** measuring).

### 5.2B — Adapter + Worker (no registry UI yet)

1. Deblur session API that **does not** displace the Upscale session.  
2. Dedicated Worker + client (INIT / RUN / CANCEL / PROGRESS).  
3. Alpha copy; source immutability; ProcessingResult errors with codes.  

### 5.2C — Tiling experiments

1. Untiled vs tiled on 384² / 512².  
2. Overlaps {16,32,48,64,…} — pick smallest acceptable.  
3. Document convention (halo-per-side) and limits.  

### 5.2D — Engine registration

1. Register `ai-deblur`; keep Auto/Balanced unchanged.  
2. Progress/cancel/stale protection parity with Upscale.  

### 5.2E — UI (later explicit stage)

1. Separate Deblurring / AI card; never relabel Unsharp Mask as AI.  

### Exit criteria for “works”

- WASM inference succeeds on real hardware for 256².  
- Hash-pinned model.  
- Cancel never returns SUCCESS.  
- Tile seams meet predeclared targets **or** documented failure.  
- Upscale regression suite still green.

---

## 13. Verdict

### **READY WITH RISKS**

A suitable primary model (**NAFNet-GoPro-width32**) and an implementation path that reuses LumaTrace’s ORT / Worker / tiling / registry patterns are identified, with license and architectural compatibility that look workable on paper.

Remaining blockers before claiming production readiness:

1. No vendored, hash-verified, WASM-proven ONNX in-repo yet.  
2. Inference time and peak memory on Ryzen 7 3700U are **Estimates** only.  
3. Tiling overlap for NAFNet is unmeasured.  
4. Restormer remains a quality fallback, not the first integration target.  
5. MPRNet is **not** the default due to Academic Public License.

**Stage 5.2 should not begin until explicitly requested.** This Stage 5.1 deliverable does not download models or modify application code.
