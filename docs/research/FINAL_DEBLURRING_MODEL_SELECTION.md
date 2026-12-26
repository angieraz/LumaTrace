# Stage 7.4 — Final AI Deblurring Model Selection for LumaTrace

**Date:** 2026-12-08  
**Scope:** Research only. **No** production, UI, engine, Worker, gate, or vendor-weight changes.  
**Host:** AMD Ryzen 7 3700U · Windows · PyTorch 2.9.0+cpu · onnxruntime 1.23.2 CPU · ORT Web **1.31.1** WASM (prior stages)  
**Artifacts:** `docs/research/final-deblur-comparison/` (`results.json`, PNGs, ConvIR research weights)

Evidence labels:

| Label | Meaning |
|-------|---------|
| **MEASURED** | Produced on this machine in Stage 7.4 or a cited prior LumaTrace stage |
| **REPORTED** | Paper / README / leaderboard; not re-run here |
| **ESTIMATE** | Derived, not timed |
| **NOT VERIFIED** | Not measured |

Official GoPro / HIDE / RealBlur / DPDD test sets are **not vendored**. Paper PSNR is **not** ranked against LumaTrace 256×256 fixtures.

---

## Final decision

**Keep NAFNet-GoPro-width32 as the sole production motion-deblurring model**, with the existing quality gates, Worker-only path, zero-pad ×16, and 1024² hard max.

No later architecture (FSNet, ConvIR, UniMotion-w64, Restormer, RT-Focuser, or the 2023–2026 field surveyed below) is both **visually better on LumaTrace photographs** and **runnable in ONNX Runtime Web 1.31.1**.

This is not “NAFNet won GoPro.” NAFNet **fails catastrophically** on `real_img0` / `real_img13`; the gates correctly refuse those outputs. Replacements that survive those two photographs either **cannot export to WASM** (FSNet, ConvIR) or **lose motion quality on the photos NAFNet already restores** (UniMotion-w64, Restormer DPDD).

**Do not reopen the search** unless a new candidate has **all** of: MIT/Apache (code **and** weights), public official checkpoint, no FFT/Mamba/`unfold` in the forward graph, and a **MEASURED** win on LumaTrace motion photographs **plus** near-sharp texture/text **plus** `real_img0`/`13` without new invented structure.

---

## 1. What this stage added

Prior stages already closed Ghost-DeblurGAN, MIMO-UNet+, RT-Focuser, AdaIR, FFTformer, DeMoE, F2former, FSNet GoPro, Restormer DPDD (defocus), and NAFNet-64 UniMotion. Stage 7.4 did **not** repeat those hunts. It:

1. Re-read every deblur research report and `results.json`.
2. Searched 2023–2026 image (not video, not event-camera) motion models for commercial-compatible licenses and ONNX/WASM feasibility.
3. Acquired **ConvIR GoPro** (the Stage 7.2 gap) into a **research** folder — not `vendor/models/`.
4. Ran ConvIR on the **same 56 LumaTrace fixtures** as Stage 7.3B FSNet vs NAFNet.
5. Filled the Restormer DPDD and UniMotion **`real_img0` / `real_img13` gaps**.
6. Compared all viable rows in one table and chose **one** production motion model.

LPIPS was not installed; no new dependency was added.

---

## 2. Production contract (unchanged)

| Item | Value |
|------|--------|
| Method | `ai-deblur-nafnet-gopro-w32` |
| ONNX | `vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx` |
| SHA-256 | `4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936` |
| Pad | zero, right/bottom, multiple of **16** |
| Runtime | ORT Web 1.31.1 WASM, Worker-only above 64×64 |
| Hard max | side 1024 and area 1024², **no tiling** |
| Gates | reject NaN/Inf; reject `clipPct > 25` or `maxAbs > 2.5` |

1024² WASM inference is **MEASURED 109.4 s** (Stage 5.5D) — inside the 1–2 minute budget.

---

## 3. New-candidate search (2023–2026)

Video models (BSSTNet, DSTNet+, Turtle, Shift-Net, RVRT) need **clips**, not a still photograph. Event-camera models need an event stream. Both are **out of scope**.

| Candidate | License | Weights | ONNX/WASM | Why it is not the production pick |
|-----------|---------|---------|-----------|-----------------------------------|
| **ConvIR GoPro** (TPAMI 2024) | MIT code | Official Drive `convir_gopro.pkl` **MEASURED** 59 688 013 B, SHA `06729afd…eb99985ca`, 14.83 M params | `F.unfold` → `aten::im2col`; GAP; InstanceNorm; **fails below ~256²** | **MEASURED** LumaTrace run: solves `real_img0` lattice, **explodes** mild text, **destroys** near-sharp texture, **smears** `real_img13`. No WASM path. |
| **FSNet GoPro** (already 7.3B) | MIT | Official `gopro.pkl` | unfold **MEASURED** fail opset 17/18 | Same product bar miss as ConvIR; slightly higher motion mean only because NAFNet lattices are in the average. |
| **LaKDNet** | **AGPL-3.0** | Yes | CNN, theoretically exportable | **Rejected on license** (network copyleft). **REPORTED** GoPro 33.35 / 33.72. |
| **EVSSM** (CVPR 2025) | MIT | Drive | Mamba `selective_scan_fn` — **not** ORT Web | **REPORTED** GoPro 34.51. Architecture incompatible. |
| **MISCFilter** (CVPR 2024) | MIT | Drive | Forward **`torch.fft.rfft2`** | Same FFT block as FFTformer (**MEASURED** non-export). |
| **X-Restormer** | MIT | HF `deblur_300k.pth` | Softmax MDTA (Restormer family) | **REPORTED** GoPro 33.44 vs NAFNet-w64 33.08 **in that paper’s protocol**. Restormer-class WASM is **MEASURED ~6× slower** than NAFNet @256² with **no** LumaTrace motion win from the DPDD sibling. Not acquired (104 MB); would not change the WASM quality/stability bar. |
| **NAFNet-GoPro-width64** | MIT | HF SHA `329d3ab4…` **REPORTED** 272 MB | Same SCA GAP as w32 | **REPORTED** GoPro ~33.71. UniMotion **w64 already MEASURED worse** on LumaTrace shake (−10.6 dB). Larger RSS ~1 GB. Same lattice class. Not downloaded. |
| **NAFNetLocal / TLC** | MIT (same weights) | — | Windowed SCA | Only **tiling unlock** for current w32; **not** a quality upgrade. Never exported. |
| **Restormer motion `.pth`** | MIT | GitHub Release ~100 MB | Softmax; DPDD sibling already WASM | **REPORTED** GoPro ~32.92 ≈ w32. DPDD Restormer **MEASURED ΔPSNR −0.28** on `photo_img1_motion`. Not a motion upgrade. |
| **AdaRevD / LoFormer / Stripformer / DeepRFTv2** | “Other” / no SPDX | Drive/Baidu | FFT / reversible / unclear TOU | **Blocked** (license + operators). |
| **DeMoE** | **CC BY-NC-SA 4.0** | HF | GAP + MoE | Non-commercial. |
| **F2former** | none | none | FRFT | No implementation. |
| **MIMO-UNet+** | **no LICENSE** | not downloaded | Fully conv, tile-friendliest CNN | Still legally blocked. |
| **UFPNet / LDeblur** | none / no code | — | — | Unavailable. |
| **MPRNet** | Academic non-commercial | — | — | Blocked. |
| **SFHformer** | MIT-family likely | GoPro listed | FFT in Transformer | ONNX-blocked. |

**No additional commercially-licensable, ONNX-ready, photograph-proven winner exists in this survey.**

---

## 4. LumaTrace quality (identical 256×256 fixtures)

Protocol: same `docs/research/nafnet-quality` entries as Stage 7.3B (56 cases). NAFNet = production ONNX via ORT CPU. FSNet = official `output[2]`, reflect ×8. ConvIR = official `output[2]`, reflect ×32. No source resizing.

### 4.1 Motion with ground truth (n = 38)

| Model | Mean PSNR | Mean ΔPSNR | Mean ΔSSIM | clip ≥ 50% | PSNR wins vs NAFNet |
|-------|-----------|------------|------------|------------|---------------------|
| **FSNet** | 26.33 | **+1.153** | +0.0345 | 0 | 20 |
| **ConvIR** | 25.80 | +0.621 | −0.0117 | 1 | 20 |
| **NAFNet-w32** | 24.51 | −0.669 | −0.005 | 3 | — |

FSNet/ConvIR **means are inflated by NAFNet lattices** (`realish_img0_*`, vegetation L21). On photographs NAFNet already accepts, the three models are a **near-tie**:

| Case | ConvIR ΔPSNR | NAFNet ΔPSNR | FSNet ΔPSNR |
|------|-------------:|-------------:|------------:|
| `photo_img1_motion` | **+4.08** | +3.86 | +3.84 |
| `photo_img100_motion` | **+3.45** | +3.20 | +3.45 |
| `realish_img104_shake` | **+9.95** | +9.36 | +9.50 |

A +0.2 dB edge on `photo_img1` is **not** a product replacement, and the contact sheet shows the same recovered person/rock/arch for ConvIR, NAFNet, and FSNet.

UniMotion-w64 on `photo_img1`: **+2.84 dB** (**MEASURED** 7.4) — worse than w32. Restormer DPDD: **−0.28 dB** — not a motion model.

### 4.2 Real photographs (no invented scores)

| Photo | NAFNet | ConvIR | FSNet | Restormer DPDD | UniMotion-w64 |
|-------|--------|--------|-------|----------------|---------------|
| **`real_img0`** wallpaper | **lattice** clip 97.8% [−127, 116] | coherent, clip 3.3% | coherent, clip 2.8% | coherent, clip 1.8% | coherent, clip 3.5% |
| **`real_img13`** night sky | **lattice** clip 95.9% | **orange smear** on tent/horizon, clip 0.18% | **sky ripples**, clip 0.14% | **closest to source**, clip 0.00% | close to source, clip 0.02% |
| `real_img101` / `104` / `10` | stable | stable | stable | not re-run | not re-run |

Gates already refuse NAFNet on `real_img0`/`13`. ConvIR and FSNet **do not** produce a lattice there, but they **invent different structure** on `real_img13`. Restormer/UniMotion look safer on that night sky **and fail as motion restorers**.

Sheets: [`final-deblur-comparison/compare/real_img0_as_is.png`](final-deblur-comparison/compare/real_img0_as_is.png), [`real_img13_as_is.png`](final-deblur-comparison/compare/real_img13_as_is.png).

### 4.3 Near-sharp / text / texture

| Case | ConvIR | NAFNet | FSNet |
|------|--------|--------|-------|
| landscape | **PSNR 45.0**, sun round | 34.1, sun smeared | 42.2, sun round |
| text (clean) | 21.8, clip 11.7% | **explodes** 4.9 / 92% | **explodes** 5.2 / 80% |
| texture (clean) | **destroyed** 11.7 / splotchy | **preserved 37.5** | **explodes** 5.0 / 73% |
| mild text motion L9 | **explodes** clip 96%, ΔPSNR **−13.0** | readable, −0.19 | explodes −10.0 |

NAFNet remains the **only** of the three MIMO/CNN GoPro nets that **preserves periodic texture**. ConvIR is safer than FSNet on near-sharp **text**, worse than NAFNet on **mild text motion**.

### 4.4 Catastrophic count (clip ≥ 50% or visual lattice/splotch on the 56-set)

| Model | Count | Examples |
|-------|------:|----------|
| NAFNet-w32 | 3 motion + gauss + `real_img0/13` + near-sharp text | lattice class (gates catch) |
| FSNet | 0 motion clip≥50; **2** near-sharp explosions | texture, text, `real_img13` ripples |
| ConvIR | **1** motion clip≥50 (`text L9`); texture destruction; `natural L21` clip 39% | text L9, near-sharp texture, `real_img13` smear |

**Neither FSNet nor ConvIR is “the stable model.”** They swap NAFNet’s lattice for other disasters that would need **new** gates.

---

## 5. Technical compatibility

| | NAFNet-w32 | ConvIR | FSNet | Restormer DPDD | UniMotion-w64 |
|--|------------|--------|-------|----------------|---------------|
| Checkpoint SHA | `4edd6e10…` | `06729afd…` | `565efc0c…` | `7dce451f…` | `2244e726…` (pth) |
| Params / ONNX | ~29 M / 69 MB | 14.83 M / **no ONNX** | ~13 M / **no ONNX** | ~26 M / 106 MB | 67.9 M / 272 MB |
| PyTorch infer | n/a (ONNX) | **MEASURED** | **MEASURED** | **MEASURED** | **MEASURED** |
| ONNX | self-export, parity **PASS** | unfold/im2col + min size | unfold **FAIL** 17/18 | self-export, parity **PASS** | self-export, parity **PASS** |
| WASM 1.31.1 | **production** | none | none | research Worker | research smoke |
| Odd / dynamic H,W | pad ×16 | pad ×32; **crash ≤128²** | pad ×8; AvgPool cache | pad ×8 | pad ×16 |
| RGBA | drop A, restore | not integrated | not integrated | research | research |
| Tiling | **UNSAFE** (GAP) | **UNSAFE** (GAP + IN + unfold) | **UNSAFE** | Softmax MDTA unverified | **UNSAFE** (GAP×36) |
| 256² time | WASM **~5 s**; ORT CPU **1.08 s** | PyTorch CPU **5.71 s** | PyTorch CPU **5.96 s** | WASM **~30 s**; ORT CPU **~12 s** | WASM **13.4 s** |
| 384² | ORT CPU **2.29 s** | PyTorch CPU **11.05 s** | PyTorch CPU **12.88 s** | WASM **65 s** | WASM **26.4 s** |
| 512² WASM | **21 s** | n/a | n/a | **119 s** | **68 s** |
| 1024² WASM | **109 s** | **ESTIMATE** ≫ NAFNet even if ONNX existed | n/a | **ESTIMATE 6–8 min** | not run |
| Peak RSS (this stage) | shared ~0.3–2 GB | 1.57→1.61 GB @256; 1.91→1.98 GB @384 | ~1.0–1.55 GB | 0.44–2.12 GB | ~1.1 GB @512 |

ConvIR **cannot process 128×128** (dilated ReflectionPad 7 on a 4×4 pooled map). That alone disqualifies it as a general browser method.

---

## 6. Comprehensive comparison table

Quality column is **LumaTrace MEASURED** unless marked REPORTED. WASM 1024² is MEASURED only for NAFNet-w32.

| Model | Blur type | Quality (LumaTrace) | Real photos | Catastrophes | License | Size | ONNX | WASM | 256² / 512² / 1024² | Memory | Tiling | Verdict |
|-------|-----------|---------------------|-------------|--------------|---------|------|------|------|---------------------|--------|--------|---------|
| **NAFNet-GoPro-w32** | Motion | Motion ex-catastrophe **+2.1 dB**; photos **+2…+9 dB** | 101/104/10 stable; **0/13 lattice** | lattice on wallpaper/night/gauss | MIT + BasicSR | 69 MB | Yes, parity | **Yes** | 5 s / 21 s / **109 s** | ~0.3 GB sess | **Unsafe** | **ACCEPT — production** |
| NAFNet-64 UniMotion | Mix motion | Shake **−10.6 dB vs w32** | **0/13 now MEASURED stable** | Safer gauss; worse motion | Arch MIT; weights Apache-2.0 (HF) | 272 MB | Yes | Smoke | 13 s / 68 s / n/a | ~1 GB | Unsafe | **REJECT** |
| Restormer DPDD Single | **Defocus** | Motion `photo_img1` **−0.28 dB**; defocus fixtures mixed | **0/13 MEASURED stable** | Overprocesses near-sharp landscape | MIT | 106 MB ONNX | Yes | Research | 30 s / 119 s / EST 6–8 min | 0.8–2.1 GB | Unverified | **REJECT as motion**; defocus specialist later |
| FSNet GoPro | Motion | Motion mean **+1.15 dB** (lattice-inflated) | 0 coherent; 13 **ripples** | Near-sharp texture/text | MIT | 54 MB pkl | **No** (unfold) | No | 6.0 s CPU / n/a / n/a | ~1.1 GB | Unsafe | **REJECT** |
| ConvIR GoPro | Motion | Motion mean **+0.62 dB**; photo near-tie | 0 coherent; 13 **orange smear** | Text L9 explode; texture destroy; no 128² | MIT | 60 MB pkl | **No** (unfold + pad) | No | 5.7 s CPU / n/a / n/a | ~1.6 GB | Unsafe | **REJECT** |
| RT-Focuser | Motion | LumaTrace **NOT RUN**; **REPORTED** GoPro 30.67 | **NOT TESTED** | GAP×4 | MIT | 12 MB ONNX | Official fp16 | Smoke | 3.2 s / n/a / n/a | small | Unsafe | **REJECT** |
| Ghost-DeblurGAN | Marker | **NOT VERIFIED**; **REPORTED** 28.79 | — | InstanceNorm | MIT | 6 MB | No | No | — | — | Unsafe | **REJECT** |
| MIMO-UNet+ | Motion | **NOT VERIFIED**; **REPORTED** 32.45 | — | — | **No LICENSE** | — | Community No-LICENSE | — | — | — | **Likely safer** | **REJECT (legal)** |
| AdaIR | All-in-one | **REPORTED** GoPro 28.12 | — | FFT | MIT code | — | **FAIL** fft2 | No | — | — | Unsafe | **REJECT** |
| FFTformer | Motion | **REPORTED** 34.21 | — | FFT | MIT | 66 MB pth | **FAIL** rfft2 | No | — | — | Unsafe | **REJECT** |
| DeMoE | Unified | **REPORTED** 30.06 | — | MoE OOD | **CC BY-NC-SA** | 77 MB | No | No | — | — | Unsafe | **REJECT** |
| F2former | Motion+defocus | **REPORTED** 35.17 unreproducible | — | — | **No code** | — | No | No | — | — | — | **REJECT** |
| EVSSM | Motion | **REPORTED** 34.51 | — | Mamba | MIT | — | No | No | — | — | Unsafe | **REJECT** |
| LaKDNet | Motion | **REPORTED** 33.35–33.72 | — | — | **AGPL-3.0** | — | Unverified | — | — | — | Unverified | **REJECT (license)** |
| MISCFilter | Motion | **REPORTED** ~34.1 | — | rfft2 | MIT | — | **FAIL** FFT | No | — | — | Unverified | **REJECT** |
| X-Restormer | Motion | **REPORTED** 33.44 | **NOT RUN** | Softmax | MIT | 104 MB | Likely | Slow Restormer-class | EST ~30 s / 2 min / 6–8 min | ~2 GB | Unverified | **Further testing not justified for motion default** |
| NAFNet-GoPro-w64 | Motion | **REPORTED** 33.71; LumaTrace **NOT RUN** (Uni w64 lost) | Same SCA risk | Same lattice class **ESTIMATE** | MIT | 272 MB | Likely | Heavy | EST ≫ w32 | ~1 GB | Unsafe | **REJECT as default** |
| Restormer motion | Motion | **REPORTED** 32.92 | DPDD sibling fails motion | Near-sharp | MIT | ~100 MB | Likely | Slow | like DPDD | ~2 GB | Unverified | **REJECT as default** |
| NAFNetLocal | Motion (same w32) | Same pixels | Same | Same | MIT | 69 MB | Not exported | — | — | — | **Would enable tiles** | **Further testing only if 1024² must grow** — not a quality pick |

---

## 7. Why NAFNet stays

1. **It is the only stack that already works in the browser** with hashed weights, Worker isolation, gates, and a **MEASURED** 1024² time inside budget.
2. **On motion-blurred natural photographs that pass the gates, nothing MEASURED is substantially sharper.** ConvIR/FSNet are within ~0.2 dB on `photo_img1` / `photo_img100`. UniMotion is worse. Restormer DPDD is worse.
3. **Catastrophes are gated, not shipped.** Replacing NAFNet with ConvIR/FSNet would ship **ungated** text/texture explosions and `real_img13` invented texture, with **no** WASM graph.
4. **Faster/smaller models (RT-Focuser, Ghost) are weaker** on paper and not safer to tile.
5. **Higher paper PSNR (EVSSM 34.5, AdaRevD 34.5, X-Restormer 33.44)** is the wrong axis: FFT/Mamba/unfold/license, or Restormer-class cost without a LumaTrace photo win.

Replacing NAFNet is **not justified**.

---

## 8. What is *not* the motion default (still true)

- **Restormer DPDD** remains the only WASM-capable **defocus** specialist. Stage 7.4 shows it is **stable on `real_img0`/`13`** and **useless as motion**. Optional later track: official DPDD + real optical-defocus photos + near-sharp gates. **Not this decision.**
- **NAFNetLocal** is the only honest way to **tile** the current weights. It does not raise photograph quality.
- **Classical Blur Analyzer** (Stage 5.4B) is still the right **router**, not a second neural default.

---

## 9. Reproducibility

```text
python scripts/convir/run_final_selection.py
```

Writes `docs/research/final-deblur-comparison/results.json` and `compare/*.png`. ConvIR weights stay under `final-deblur-comparison/weights/` (research NOTICE). Production `vendor/models/nafnet-gopro-w32/` is read-only in this stage.

Prior machine JSON reused, not re-invented: `fsnet-quality/results.json`, `nafnet-quality/results.json`, `nafnet64-unimotion/quality/compare.json`, `restormer-dpdd/quality.json`.

---

## 10. Stop

**Stage 7.4 complete.** Search closed unless a genuinely new candidate meets the bar in the decision section. Production motion deblurring remains **gated NAFNet-GoPro-width32**.
