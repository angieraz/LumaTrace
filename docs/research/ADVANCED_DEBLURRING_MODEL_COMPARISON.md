# Stage 7.2 — Advanced Deblurring Model Comparison

**Date:** 2026-12-08  
**Scope:** Research and benchmarking only. **No** production method registration, UI change, engine change, quality-gate change, or modification of existing NAFNet / Restormer vendor files.  
**Host (baselines):** AMD Ryzen 7 3700U · Windows · Node v20.19.0 · PyTorch 2.9.0+cpu · ONNX Runtime Web **1.31.1** WASM · dedicated Worker  
**Candidates:** FSNet, AdaIR, FFTformer, DeMoE, F2former (plus a short extra note on ConvIR)

Evidence labels used below:

| Label | Meaning |
|-------|---------|
| **MEASURED** | Produced on this machine in Stage 7.2 or a prior LumaTrace stage with recorded artifacts |
| **PARTIALLY VERIFIED** | Source, LICENSE, GitHub API, or Hugging Face metadata inspected; not a full product run |
| **REPORTED** | Paper / README / leaderboard numbers; **not** re-run here |
| **ESTIMATE** | Derived from parameter count, pixel scaling, or community notes |
| **NOT VERIFIED** | No confirmation in this stage |

---

## 1. Final decision

None of the five Stage 7.2 candidates is ready to replace NAFNet-GoPro-width32 in LumaTrace. None was ONNX-exported or WASM-benchmarked as a full graph in this stage. Official GoPro / HIDE / RealBlur / DPDD test sets are **not vendored** and were **not** re-evaluated; published PSNR/SSIM numbers below must **not** be compared as if they shared one protocol.

1. **Best motion deblurring candidate for LumaTrace today:** keep **NAFNet-GoPro-width32** with existing quality gates. Among the new names, **FSNet (motion checkpoint)** is the only MIT convolutional candidate whose **REPORTED** GoPro/HIDE/RealBlur scores exceed NAFNet-w32, but its weights were not acquired (Google Drive) and its `unfold` / GAP ops failed or are tiling-unsafe for ONNX Runtime Web. **Do not replace NAFNet.**
2. **Best defocus deblurring candidate for LumaTrace today:** the already-acquired **Restormer DPDD Single** research artifact remains the only defocus model with **MEASURED** PyTorch→ONNX→WASM inference on this stack. Quality on LumaTrace fixtures is **mixed**; official DPDD was not run. **FSNet (separate defocus checkpoint)** is the paper-side runner-up (DPDD single **REPORTED** 26.22 / 0.811 vs Restormer **REPORTED** 25.98 / 0.811) but has the same weight-acquisition and ONNX blockers. **Do not claim FSNet beat Restormer on LumaTrace photographs — that experiment was not run.**
3. **One model for both blur types:** **No.** AdaIR’s all-in-one GoPro score is **REPORTED** 28.12 dB — far below dedicated motion models — and AdaIR is **not** a DPDD defocus model. DeMoE is designed as unified motion+defocus but is **CC BY-NC-SA 4.0** (non-commercial) and was not inferred here. FSNet uses **separate task folders and checkpoints**; that is two models, not one.
4. **Replace or supplement NAFNet?** **Do not replace.** A later stage may **supplement** NAFNet with Restormer DPDD **only after** official-DPDD and real optical-defocus photographs plus near-sharp gates. FSNet is a research follow-up if Drive weights can be hashed and `unfold` rewritten; it is not an integration candidate now.
5. **Does a 1–2 minute WASM budget buy better quality?** **Not with these five graphs.** NAFNet already spends **MEASURED ~109 s at 1024²**. Restormer is **MEASURED ~119 s at 512²** with mixed fixture quality. FFT-based graphs (**FFTformer, AdaIR**) **do not export** to ONNX opset 17 on this PyTorch (**MEASURED**). Spending 1–2 minutes on a larger NAFNet or Restormer crop is already possible; none of the new checkpoints demonstrated a visual gain that would justify a larger download or a new Worker.

**Do not integrate anything from this stage.**

---

## 2. Comparison table

WASM and 1024² columns for new models are **not timed**. A dash means the full-model run was blocked (no weights, no code, license, or ONNX operator failure). Baseline 1024² times are **MEASURED** NAFNet / **ESTIMATE** Restormer.

| Model | Blur type | License (code) | Weights | ONNX | WASM | Quality | 1024² time | Verdict |
|-------|-----------|----------------|---------|------|------|---------|------------|---------|
| **NAFNet-GoPro-w32** (baseline) | Motion (GoPro); **not** a defocus specialist | Apache-2.0 (NAFNet repo; prior stage) | **MEASURED** ~69 MB ONNX in `vendor/models/nafnet-gopro-w32/` | Yes, Conv + `GlobalAveragePool` (SCA) | **MEASURED** Worker | Motion often useful; **destructive** on `real_img0` / `real_img13` (gates reject) | **MEASURED 109.4 s** | **KEEP (gated default)** — not a Stage 7.2 new pick |
| **Restormer DPDD Single** (baseline) | Optical defocus (DPDD single); **not** motion | MIT (relicense 2025-10-23) | **MEASURED** 104.7 MB `.pth` / 106.3 MB ONNX | Yes, Softmax MDTA, no FFT | **MEASURED** to 512² | Mixed on LumaTrace synth/real fixtures; overprocesses near-sharp | 512² **MEASURED ~119 s**; 1024² **ESTIMATE ~6–8 min** (not run) | **PROMISING — MORE TESTS REQUIRED** (defocus only) |
| **FSNet** | Motion **or** defocus via **separate** ckpts | **MIT** (`c-yn/FSNet` LICENSE) | Google Drive folder; **byte size NOT VERIFIED**. Params **REPORTED ~13.3 M** → **ESTIMATE ~50–55 MB F32** | No official ONNX. **MEASURED:** `AdaptiveAvgPool2d`→`GlobalAveragePool`; `unfold`/`col2im` **fails** opset 17 and 18 | Not run. GAP + unfold make a faithful WASM graph **high-risk** | **REPORTED** GoPro 33.29 / HIDE 31.05 / RealBlur-R 35.84 / DPDD-S 26.22. LumaTrace photographs **NOT VERIFIED** | **NOT VERIFIED** | **PROMISING — MORE TESTS REQUIRED** |
| **AdaIR** | All-in-one (denoise/derain/dehaze/**motion**/low-light). **No DPDD defocus task** | **MIT** (`c-yn/AdaIR` LICENSE) | Google Drive `adair5d.ckpt`; **byte size NOT VERIFIED**. Params **REPORTED ~28.8 M** → **ESTIMATE ~110 MB F32** | **MEASURED** `torch.fft.fft2` **does not export** opset 17. Also Softmax MDTA + GAP | Not a practical ORT Web path | **REPORTED** 5-task GoPro **28.12 / 0.858** — below dedicated NAFNet. LumaTrace **NOT VERIFIED** | **NOT VERIFIED** | **RESEARCH ONLY** |
| **FFTformer** | Motion (GoPro / RealBlur ckpts). **Not** an official defocus model | **MIT** (`kkkls/FFTformer` `license`) | GitHub Release `fftformer_GoPro.pth` **MEASURED 66 441 171 B (63.4 MB)** via API. RealBlur ckpt on Drive (**size NOT VERIFIED**) | **MEASURED** `aten::fft_rfft2` **does not export** opset 17 | Reject for WASM | **REPORTED** GoPro 34.21 / HIDE 31.62 / RealBlur-J 32.62 / RealBlur-R 40.11. DPDD is **not** an official FFTformer result | **NOT VERIFIED** (community notes huge full-frame RAM) | **REJECTED** (WASM / ONNX). PyTorch-only research remains possible |
| **DeMoE** | Unified: camera motion, object motion, low-light motion, defocus (AIO-Blur) | **CC BY-NC-SA 4.0** (repo LICENSE **and** HF card). Paper **CC BY-NC-ND** | HF `Cidaut/DeMoE` `DeMoE.pt`; repo **MEASURED `usedStorage` 80 848 778 B (~77.1 MB)** | No official ONNX. NAFBlock SCA → GAP; MoE router / top-k is graph-hostile | Same tiling class as NAFNet + routing | **REPORTED** (AIO-Blur trained, **not** comparable to dedicated GoPro SOTA): GoPro 30.06 / DPDD 25.56. Task-specific DeMoE\* closer to NAFNet | **NOT VERIFIED** | **REJECTED** (non-commercial redistribution). Academic research only |
| **F2former** | Paper claims **both** motion and defocus (separate trainings A/B/C) | Paper on CVF/arXiv; **no public LICENSE because there is no public repo** | **No public code or checkpoints found** (WACV 2025 / arXiv:2409.02056; CVF page has no code link) | FRFT + Wiener + GAP + Softmax — not an ONNX/WASM candidate even if code appeared | Impossible without an implementation | **REPORTED** F2former-B GoPro **35.17** / HIDE **33.43** / DPDD-S combined **28.89**. **Cannot be reproduced here** | **NOT VERIFIED** | **REJECTED** |

---

## 3. What this stage did and did not run

### Done

- Official repos, papers, LICENSE files, and architecture sources fetched (**PARTIALLY VERIFIED**).
- Code vs weight terms treated separately. A repo MIT license does **not** automatically cover Drive/OneDrive blobs; DeMoE’s HF card independently marks **cc-by-nc-sa-4.0**.
- Operator probe on this PyTorch: FFT, GAP, unfold (**MEASURED**, `docs/research/advanced-deblur/onnx-op-probe.json`).
- Reused LumaTrace fixtures and **MEASURED** NAFNet / Restormer outputs (no new production inference).
- Visual review of NAFNet failure photographs `real_img0`, `real_img13` and Restormer vs NAFNet motion/defocus/near-sharp PNGs.

### Not done (documented, not invented)

| Item | Reason |
|------|--------|
| Full GoPro / HIDE / RealBlur-J/R / DPDD re-score | Datasets not in the repo (tens of GB); licenses not re-cleared for bulk download in this stage |
| PyTorch inference of FSNet / AdaIR / FFTformer / DeMoE / F2former on LumaTrace photos | FSNet/AdaIR weights on Google Drive (not downloaded); FFTformer GoPro pth exists but ONNX/WASM is the product constraint and FFT does not export; DeMoE is NC; F2former has no code |
| Full-model ONNX export of any new candidate | Blocked by missing weights and/or **MEASURED** operator failures |
| WASM ladder 256–1024² for new models | No valid ORT graph |
| Tiling experiments on new models | Forbidden unless the architecture is shown to support it; GAP/FFT/MoE do not |

Published leaderboard numbers are **REPORTED** only. They used different crops, trainings, and color pipelines. **Do not rank LumaTrace quality from those columns.**

---

## 4. Baselines on LumaTrace fixtures (MEASURED)

Existing artifacts were left intact and reused as the only pixel-level evidence.

### 4.1 NAFNet-GoPro-width32

Sources: `docs/research/NAFNET_QUALITY_BENCHMARK.md`, `nafnet-quality/`, `NAFNET_RESOLUTION_BENCHMARK.md`.

| Fact | Evidence |
|------|----------|
| Motion synthetic (81-case subset) | Mean motion ΔPSNR **−0.67** including catastrophes; **+2.11** excluding them (**MEASURED**) |
| Defocus synthetic | Not a DPDD model; some disk-blur cases still gain vs blur; **not** optical defocus |
| Real photographs | `real_img101` / `104` / `10` stable (clipPct 0.6–3.5%). **`real_img0` clipPct ≈ 97.8%**, **`real_img13` ≈ 95.9%** — gates **NAFNET_QUALITY_REJECTED** |
| WASM 256² | **~5.0 s** infer |
| WASM 384² | **~7.5 s** |
| WASM 512² | **~21.2 s** |
| WASM 768² | **~45.6 s** |
| WASM 1024² | **~109.4 s**, finite, Worker stable |
| Init | **~3.8 s**, RSS after init **~314 MB** |

**Visual — `real_img0`:** input is a smooth Windows-style blue wallpaper (already sharp, almost no texture). NAFNet output is a high-frequency rainbow lattice — invented structure, extreme clipping. **Worse than the original.** Gate rejection is correct.

**Visual — `real_img13`:** night-sky / tent photograph. NAFNet output is posterized noise. **Worse than the original.** Gate rejection is correct.

These two photographs remain the required failure set for any successor. A model that “wins GoPro” but explodes on `real_img0` is not a default method.

### 4.2 Restormer DPDD Single

Source: `docs/research/RESTORMER_DPDD_VERIFICATION.md`, `restormer-dpdd/quality.json` + PNGs. Same 256² fixtures, same preprocessing family (RGB float [0,1]; Restormer uses reflect-pad ×8 vs NAFNet zero-pad ×16 — **not** identical pad, so PSNR is comparable only as LumaTrace-harness evidence, not as a paper protocol).

| Case | Kind | Restormer ΔPSNR | NAFNet ΔPSNR | Visual note |
|------|------|----------------:|-------------:|-------------|
| `synth_landscape_defocus_r5` | synth disk | **−3.21** | +1.98 | Restormer softer / more smeared than NAFNet |
| `synth_landscape_defocus_r8` | synth disk | **−2.19** | +1.30 | Same |
| `synth_building_defocus_r5` | synth disk | +1.82 | +1.82 | Similar structure recovery |
| `synth_text_defocus_r5` | synth disk | −0.22 | +0.21 | Neither restores text well |
| `synth_texture_defocus_r8` | synth disk | −0.27 | +0.10 | Weak |
| `realish_img104_soft` | soft | +1.27 | **+3.77** | NAFNet stronger on this soft motion-like case |
| `photo_img1_motion` | motion photo | **−0.28** | **+3.86** | Restormer leaves the running figure smeared; NAFNet sharpens (possible hallucination on water/sky — still preferable to Restormer here) |
| `near_sharp_landscape` | already sharp | PSNR 29.8 vs GT; meanAbs vs input **0.024** | not in that JSON | Restormer **alters** a sharp input |

**Motion vs defocus independently:** Restormer DPDD **failed** the motion photograph relative to NAFNet. Synth “defocus” disks are **not** DPDD optics; Restormer losing to NAFNet there does **not** prove Restormer is a bad defocus model — it proves LumaTrace’s current synth protocol is the wrong defocus test. Official DPDD remains **NOT VERIFIED** on this machine.

WASM (**MEASURED**): init ~12.6 s / ~443 MB RSS; 256² ~30 s / ~787 MB; 384² ~65 s / ~1.3 GB; 512² ~119 s / ~2.1 GB. Browser research page + research Worker cancellation **PASS** in 6.1A.

---

## 5. Candidate dossiers

### 5.1 FSNet — Frequency Selection Network

| Field | Finding | Status |
|-------|---------|--------|
| Paper | Cui et al., *Image Restoration via Frequency Selection*, IEEE TPAMI 2023 | REPORTED |
| Repo | https://github.com/c-yn/FSNet | PARTIALLY VERIFIED |
| Code license | MIT, Copyright 2023 Yuning Cui | PARTIALLY VERIFIED (`LICENSE`) |
| Weights terms | Checkpoints only on [Google Drive folder](https://drive.google.com/drive/folders/1bZb9L660t4jL2wAqr23iTg6eyAnCuUBt); **no weights TOU file**. MIT covers the software, not automatically the Drive blobs | NOT VERIFIED |
| Architecture | U-Net of `ResBlock`s. Frequency split via `dynamic_filter` (AdaptiveAvgPool → 1×1 conv → **Softmax** → **unfold** modulation) plus `Gap` / `Patch_ap` using **windowed average pooling** (`AvgPool2d(base_size=80)` from `train_size=(1,3,256,256)`) | PARTIALLY VERIFIED (`Motion_deblurring/models/layers.py`) |
| Blur types | **Separate** `Motion_deblurring/` vs defocus training dirs. Issue #10 asked for defocus code. **Do not treat one ckpt as both** | PARTIALLY VERIFIED |
| Training data | Motion: GoPro (+ HIDE eval). Defocus: DPDD (paper). Indoor/outdoor dehaze variants differ (`AdaptiveAvgPool2d` vs `AvgPool2d`, issue #15) — **not** the motion graph | REPORTED |
| PyTorch | Official `main.py` / `eval.py` | PARTIALLY VERIFIED |
| ONNX | None official. Probe: GAP exports; **unfold/col2im fails** | MEASURED / absent |
| WASM | Blocked until unfold is rewritten and GAP tiling is accepted or removed | ESTIMATE |
| Memory | 13.3 M conv U-Net: **ESTIMATE** activations in the NAFNet-w32 class or slightly higher; not Restormer-class attention | ESTIMATE |

**REPORTED scores** (author README; **not** same protocol as NAFNet-w32 LumaTrace runs):

| Set | PSNR | SSIM |
|-----|-----:|-----:|
| GoPro | 33.29 | 0.963 |
| HIDE | 31.05 | 0.941 |
| RealBlur-R | 35.84 | 0.952 |
| RSBlur | 34.31 | 0.872 |
| DPDD single | 26.22 | 0.811 |

**Tiling:** global + window average pooling and AdaptiveAvgPool in `dynamic_filter` put FSNet in the **same unsafe class as NAFNet SCA**. Do not tile unless a future full-vs-tile experiment shows otherwise.

**Verdict rationale:** Best **paper** motion/defocus pair under MIT with a convolutional backbone. Blocked today by Drive weights, unfold ONNX failure, and no LumaTrace pixels. **PROMISING — MORE TESTS REQUIRED**, not recommended.

---

### 5.2 AdaIR

| Field | Finding | Status |
|-------|---------|--------|
| Paper | Cui et al., ICLR 2025, arXiv:2403.14614 | REPORTED |
| Repo | https://github.com/c-yn/AdaIR | PARTIALLY VERIFIED |
| Code license | MIT, Copyright 2024 Yuning Cui | PARTIALLY VERIFIED |
| Weights | [Drive folder](https://drive.google.com/drive/folders/1x2LN4kWkO3S65jJlH-1INUFiYt8KFzPH) `ckpt/` for 3-task and 5-task (`adair5d`). **No separate TOU**. Size **NOT VERIFIED** | NOT VERIFIED |
| Architecture | Restormer U-Net **plus** `FreModule`: `torch.fft.fft2` / `ifft2`, `torch.roll` shift, AdaptiveAvgPool threshold, Softmax channel-cross attention | PARTIALLY VERIFIED (`net/model.py`) |
| Blur types | Five-task all-in-one: denoise, derain, dehaze, **GoPro motion**, LOL enhance. **No DPDD / defocus experiment in the paper tables** | REPORTED |
| Training | Combined 5-task mix (INSTALL.md). Deblur subset is GoPro only | REPORTED |
| PyTorch | `test.py --mode 3` deblur / `--mode 6` five-task | PARTIALLY VERIFIED |
| ONNX | **MEASURED** `aten::fft_fft2` unsupported at opset 17 | MEASURED |
| WASM | FFT + 44-class Softmax (Restormer-like) + GAP | ESTIMATE: worse than Restormer DPDD, with no export |

**REPORTED 5-task GoPro:** **28.12 / 0.858** (AdaIR paper Table 5). Dedicated NAFNet-GoPro-w32 is **REPORTED ~32.87**. AdaIR is **not** a better motion deblurrer; it is a multi-degradation restorer that happens to include blur.

**Verdict rationale:** MIT and interesting research, but the deblur score is too low, defocus is unsupported, and FFT blocks ONNX. **RESEARCH ONLY.**

---

### 5.3 FFTformer

| Field | Finding | Status |
|-------|---------|--------|
| Paper | Kong et al., CVPR 2023 | REPORTED |
| Repo | https://github.com/kkkls/FFTformer | PARTIALLY VERIFIED |
| Code license | MIT (`license` file) | PARTIALLY VERIFIED |
| Weights | Release `pretrain_model` / `fftformer_GoPro.pth` **66 441 171 bytes** (**MEASURED** GitHub API). RealBlur weights on Drive | PARTIALLY VERIFIED / NOT VERIFIED (Drive) |
| Architecture | Encoder DFFN uses `torch.fft.rfft2` / `irfft2` on **8×8 patches**; decoder FSAS does the same for attention. H/W must be multiples of 8 (community: 32-align for some ports) | PARTIALLY VERIFIED (`basicsr/models/archs/fftformer_arch.py`) |
| Blur types | Motion. Official tests GoPro + RealBlur. **No official DPDD checkpoint.** Third-party RealDefocus numbers exist (**REPORTED** elsewhere) and are **not** this paper | REPORTED |
| ONNX | **MEASURED** `aten::fft_rfft2` unsupported opset 17 | MEASURED |
| WASM | No DFT-equivalent path in the LumaTrace ORT Web 1.31.1 WASM build was demonstrated; even if `DFT` existed, complex 8×8 patch FFT + `einops` reshape is not the Restormer-class graph we can ship | ESTIMATE |
| Memory | Encoder/decoder 16.6 M params but FFT feature maps; community MLX notes very large full-frame RAM. **NOT VERIFIED** here | ESTIMATE |

**REPORTED motion scores:** GoPro **34.21 / 0.969**, HIDE **31.62 / 0.9455**, RealBlur-J **32.62 / 0.9326**, RealBlur-R **40.11 / 0.9737**.

**Verdict rationale:** Strongest **published** motion numbers among models that actually have a public GoPro checkpoint — and still **unusable** on ONNX Runtime Web. **REJECTED** for LumaTrace. Do not download the 63 MB pth into `vendor/` until a non-WASM runtime exists.

---

### 5.4 DeMoE

| Field | Finding | Status |
|-------|---------|--------|
| Paper | Feijoo et al., arXiv:2508.06228, *Towards Unified Image Deblurring using a Mixture-of-Experts Decoder* | REPORTED |
| Repo | https://github.com/cidautai/DeMoE | PARTIALLY VERIFIED |
| Code license | **CC BY-NC-SA 4.0**, Copyright 2025 Fundación CIDAUT | PARTIALLY VERIFIED (`LICENSE`) |
| Weights | HF `Cidaut/DeMoE` card license **cc-by-nc-sa-4.0**. `DeMoE.pt` present; **MEASURED** model `usedStorage` **80 848 778 B**. Paper is **CC BY-NC-ND 4.0** (no derivatives) | PARTIALLY VERIFIED |
| Architecture | NAFNet encoder + MLP router (N=5 experts) + MoE decoder; inference top-k (k=1 ≈ NAFNet cost). NAFBlock **AdaptiveAvgPool2d SCA** | REPORTED / PARTIALLY VERIFIED (paper + NAFNet source) |
| Training | **AIO-Blur**: RealBlur, ReLoBlur, LOLBlur, GoPro, DPDD | REPORTED |
| PyTorch | Official `inference.sh`; optional `-t` manual expert | PARTIALLY VERIFIED |
| ONNX | None. Router + expert gating + GAP | NOT VERIFIED / high risk |
| Commercial use | **Not allowed** under NC. LumaTrace cannot vendor or ship these weights | PARTIALLY VERIFIED |

**REPORTED AIO-Blur all-in-one (DeMoE k=1)** — **different training** than dedicated GoPro SOTA; do not stack against FSNet 33.29:

| Set | PSNR / SSIM |
|-----|-------------|
| GoPro | 30.06 / 0.900 |
| RealBlur | 28.96 / 0.884 |
| ReLoBlur (object motion) | 34.52 / 0.925 |
| DPDD | 25.56 / 0.797 |
| LOLBlur | 26.84 / 0.878 |

OOD: router **fails** on RSBlur / Real-LOLBlur unless the expert is **manually** selected (paper). That is the opposite of a silent Auto method.

**Verdict rationale:** Scientifically the most explicit “one network, several blur types” design, and the license **forbids** LumaTrace redistribution. **REJECTED.** Do not download `DeMoE.pt` into this repo.

---

### 5.5 F2former

| Field | Finding | Status |
|-------|---------|--------|
| Paper | Paul et al., WACV 2025 / arXiv:2409.02056 | REPORTED |
| Code | **No GitHub, no official weights, no LICENSE file** (CVF page has no “related material” code) | PARTIALLY VERIFIED (absence) |
| Architecture (paper) | Frozen kernel-estimation block + **fractional Fourier** Wiener deconvolution (F2WD) + FRFT self-attention (F2SA) + FM-FFN; U-Net 3-scale; GAP-class pooling described | REPORTED |
| Blur types | Setting A: GoPro-trained motion (+ HIDE/RealBlur transfer). Setting B: **separate** DPDD train (single and dual-pixel). Setting C: RealBlur-trained. Paper **claims both**, but **with different trainings** — not one weight file | REPORTED |
| ONNX / WASM | Custom FRFT is not an ONNX op. Even FFT failed the probe | MEASURED (FFT analog) / ESTIMATE (FRFT) |

**REPORTED** (cannot be reproduced):

| Variant | GoPro | HIDE | RealBlur-R | RealBlur-J | DPDD-S combined |
|---------|------:|-----:|-----------:|-----------:|----------------:|
| F2former-S | 34.77 | 33.07 | 36.64 | 30.88 | — |
| F2former-B | 35.17 | 33.43 | 36.84 | 31.25 | **28.89** |
| F2former-L | 35.22 | 33.48 | 36.88 | 31.34 | — |

Paper limitation (authors): depends on a separate blur-kernel estimator; CNN assumed locally linear for Wiener — can yield erroneous feature maps.

**Verdict rationale:** Highest table in the literature survey and **zero artifacts to run**. **REJECTED.**

---

### 5.6 Extra candidate (not in the required five)

**ConvIR** (Cui et al., convolutional IR, often MIT, related frequency-selection line) was **not** fully docketed. It is expected to share pooling / Drive-weight issues with FSNet. Not a shortcut around Stage 7.2 blockers.

---

## 6. Motion vs defocus (independent)

| Question | Answer | Evidence |
|----------|--------|----------|
| Camera movement | NAFNet-w32 **MEASURED** helpful on `photo_img1_motion` (+3.86 dB). Restormer DPDD **MEASURED** slightly worse than the blur. New models **NOT VERIFIED** | LumaTrace PNGs |
| Object movement | `photo_img1` running figure: NAFNet restores a silhouette; Restormer does not. ReLoBlur **REPORTED** only for DeMoE | MEASURED / REPORTED |
| Strong directional blur | Synth motion lengths 9–21 in `nafnet-quality` — NAFNet mixed; catastrophes exist | MEASURED |
| Mild motion | NAFNet often small positive Δ; Restormer not for this | MEASURED |
| Optical defocus | **No DPDD pairs on disk.** Restormer is the only exported DPDD graph. Synth Gaussian/disk blur is a **different** degradation | MEASURED gap |
| Mild / strong synth defocus | Restormer often **loses** PSNR vs blur on landscape disks; NAFNet sometimes gains — **not** optical evidence | MEASURED |
| Already-sharp regions | Restormer **MEASURED** meanAbs 0.024 on near-sharp landscape. NAFNet **MEASURED** destroys `real_img0` (smooth sharp field). Successors must keep **or tighten** gates | MEASURED |

**Do not advertise any Stage 7.2 candidate as dual-purpose.** Papers that train twice (FSNet folders, F2former settings A vs B) are two specialists. AdaIR’s all-in-one mix **excludes defocus** and **underperforms** dedicated motion.

---

## 7. Performance target (Ryzen 7 3700U, ORT Web WASM, Worker)

### MEASURED baselines (this machine)

| Model | Init | 256² | 384² | 512² | 768² | 1024² | Peak notes |
|-------|------|------|------|------|------|-------|------------|
| NAFNet-w32 | ~3.8 s | 5.0 s | 7.5 s | 21.2 s | 45.6 s | **109.4 s** | RSS after init ~314 MB; 1024×768 left ~1.75 GB free — tight with UI+Upscale |
| Restormer DPDD | ~12.6 s | ~30 s | ~65 s | **~119 s** | **NOT RUN** | **NOT RUN** | 512² RSS ~2.1 GB |

Worker cancellation: NAFNet production and Restormer research Worker **PASS** in prior stages (**MEASURED**). Browser main thread is not used for production NAFNet inference.

### New candidates

| Model | Init / infer 256–1024 | Output validity | Cancel |
|-------|------------------------|-----------------|--------|
| FSNet / AdaIR / FFTformer / DeMoE / F2former | **NOT VERIFIED** — no WASM session | — | — |

A 1–2 minute budget **already matches** NAFNet 1024² and Restormer 512². The missing ingredient is **quality on real photographs**, not more wall-clock.

**Tiling:** still **not** used. NAFNet SCA, FSNet GAP/window pool, AdaIR GAP, DeMoE SCA, and any FFT that is windowed on the **full** feature map are global. Prior NAFNet tile benches showed seams / statistic drift.

---

## 8. Quality and safety gates (behavior, not slogans)

Required reject classes, grounded in **MEASURED** NAFNet/Restormer behavior:

| Failure | Observed | Rule |
|---------|----------|------|
| NaN / Inf | Not seen on NAFNet/Restormer WASM | Keep finite check |
| Extreme clipping | `real_img0` min/max ≈ **[−127, 116]**, clipPct **97.8%** | Keep clipPct / maxAbs gates; **do not weaken** for a higher GoPro number |
| Invented texture | `real_img0` lattice | Visual review mandatory |
| Color destruction | `real_img13` night sky | Same |
| Near-sharp drift | Restormer meanAbs 0.024 | Need a near-sharp / “prefer original” gate before any second method |
| Motion model on defocus (or reverse) | Restormer on `photo_img1_motion` ΔPSNR −0.28 | Do not default one graph for both |

A high **REPORTED** GoPro PSNR is **not** an accept criterion. F2former’s 35.17 dB is irrelevant without weights. FFTformer’s 34.21 dB is irrelevant without ONNX.

---

## 9. Dataset protocol note

If a later stage downloads public sets:

| Dataset | Role | Caution |
|---------|------|---------|
| GoPro | Synthetic averaged-frame motion | Standard test 1111 pairs; keep one crop/color pipeline for **all** models |
| HIDE | Human motion, often GoPro-trained eval | Cross-dataset, not a second training unless stated |
| RealBlur-J / R | Real camera shake | Authors warn JPEG vs RAW protocols differ (FFTformer README: use RealBlur’s official eval) |
| DPDD | Real optical defocus, dual-pixel optional | Single-image vs dual-pixel are **different** ckpts (Restormer already follows Single) |
| LumaTrace fixtures | Product truth | Must include `real_img0`, `real_img13`, `photo_img1_motion`, near-sharp, and future real defocus photos |

**Do not** mix paper-table PSNR with LumaTrace-harness PSNR in one ranking.

---

## 10. Recommendations (actionable, no integration)

| # | Decision |
|---|----------|
| 1 | **Keep NAFNet-GoPro-w32** as the only production deblur method. Gates stay. 1024² ~2 min is already the slow-but-allowed path. |
| 2 | **Do not** vendor FSNet / AdaIR / FFTformer / DeMoE / F2former in this stage. |
| 3 | **Defocus track:** Restormer DPDD remains the only WASM-capable specialist. Next research (not 7.2) = official DPDD + real camera defocus + near-sharp gate. |
| 4 | **Motion track (optional later):** acquire FSNet **motion** Drive weights only after hashing + documenting weight terms; run **PyTorch** on `real_img0` / `real_img13` / `photo_img1` **before** any ONNX attempt. If those photos still explode, **stop**. If they pass, rewrite `unfold` without `col2im` and re-probe ONNX. |
| 5 | **Ignore AdaIR** as a deblur upgrade (GoPro 28.12 all-in-one). |
| 6 | **Ignore FFTformer** for ORT Web (FFT export **MEASURED** fail). |
| 7 | **Ignore DeMoE** for shipping (NC-SA). |
| 8 | **Ignore F2former** until authors release code and MIT/Apache weights. |
| 9 | **Do not** spend a 1–2 minute budget on a bigger FFT/MoE graph hoping paper PSNR will transfer. Spend it on **gated NAFNet 1024²** and, later, **gated Restormer defocus** if DPDD photographs justify it. |

---

## 11. Artifact index (this stage)

| Path | Role |
|------|------|
| `docs/research/ADVANCED_DEBLURRING_MODEL_COMPARISON.md` | This report |
| `docs/research/advanced-deblur/onnx-op-probe.json` | MEASURED FFT / GAP / unfold export probe |
| `docs/research/nafnet-quality/` | Baseline fixtures, `real_img0` / `real_img13` inputs + restored PNGs |
| `docs/research/restormer-dpdd/quality/` | Restormer vs NAFNet vs unsharp visuals |
| `docs/research/RESTORMER_DPDD_VERIFICATION.md` | Stage 6.1A WASM/quality |
| `docs/research/NAFNET_QUALITY_BENCHMARK.md` | Stage 5.2C quality gates |
| `docs/research/NAFNET_RESOLUTION_BENCHMARK.md` | WASM 256–1024² |

Production tree (`core/`, `frontend/`, `vendor/models/nafnet-gopro-w32/`, `vendor/models/restormer-dpdd-single/`) was **not** modified.
