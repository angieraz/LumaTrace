# Stage 6.1A — Restormer DPDD Single: Model Acquisition and ONNX Verification

**Date:** 2026-12-08  
**Scope:** Research and verification only — **not** registered in the production engine; no UI; NAFNet / Real-ESRGAN / classical methods untouched.  
**Host:** AMD Ryzen 7 3700U · Windows · Node v20.19.0 · PyTorch 2.9.0+cpu · ORT Web **1.31.1** (vendored WASM)

---

## Verdict

### **VERIFIED WITH RISKS** — promising for further integration work; not production-ready yet

Technical acquisition, self-export, numerical parity, and ORT Web WASM inference **passed**. Practical quality on LumaTrace’s current fixtures is **mixed**, runtime is **much slower** than NAFNet-GoPro-w32, and official DPDD paired evaluation was **not** run in this stage.

Do **not** begin production integration automatically.

---

## 1. Repository audit (reusable infrastructure)

| Asset | Reuse |
|-------|--------|
| `vendor/onnxruntime/` ORT Web 1.31.1 WASM | Shared; SHA pins unchanged |
| NAFNet export / parity / WASM / browser pattern | Template for Restormer scripts |
| `scripts/nafnet/metrics.mjs`, `png-encode.mjs` | Quality metrics / PNG without new deps |
| `docs/research/nafnet-quality/*.f32` | Synthetic defocus + soft/motion fixtures |
| Dedicated Worker pattern (`worker_threads`) | Research Worker only (not production) |

**Conflicts / isolation**

- Restormer ONNX is ~106 MB and Softmax-heavy; co-loading with NAFNet (~69 MB) + Upscale stresses RAM.
- Padding differs: NAFNet **zero** pad ×16 vs Restormer **reflect** pad ×8.
- Must not share production NAFNet Worker / quality gates / method id.

---

## 2. Exact model identification

| Field | Value |
|-------|--------|
| Repo | https://github.com/swz30/Restormer |
| License pin | `68dc6ac472db26f16361150cb7a96a1bc87da93f` (MIT, 2025-10-23) |
| Arch pin | `basicsr/models/archs/restormer_arch.py` @ `8b1d4988…` |
| Config | `DefocusDeblur_Single_8bit_Restormer.yml` |
| Checkpoint | **`single_image_defocus_deblurring.pth`** (not motion, not dual-pixel) |
| Release URL | https://github.com/swz30/Restormer/releases/download/v1.0/single_image_defocus_deblurring.pth |
| `.pth` bytes | 104,700,429 |
| `.pth` SHA-256 | `7dce451f33f8f5e0faf7c4e3996e5dcc1bd425ecd1ada99b0f9750e490fd4c9e` |
| Tensors | 494 under `params`; **no** `skip_conv`; `patch_embed` (48,3,3,3); `output` (3,96,3,3) |
| Arch | `inp/out=3`, `dim=48`, `num_blocks=[4,6,6,8]`, `num_refinement_blocks=4`, `heads=[1,2,4,8]`, `ffn_expansion_factor=2.66`, `bias=False`, `LayerNorm_type=WithBias`, `dual_pixel_task=False` |

Strict `load_state_dict` into export-safe Restormer: **OK**.

---

## 3. License and provenance

| Period | LICENSE.md |
|--------|------------|
| 2021-12-10 → 2025-10-22 | Academic Public License (non-commercial) |
| 2025-10-23 → present | **MIT** (copyright holder Syed Waqas Zamir) |

- Weights shipped on GitHub Releases v1.0 (2022) with the project; **no separate weights TOU** found.
- Author relicensed the repo to MIT; community redistributions treat Restormer weights as MIT (distinct from MPRNet/MIRNet Academic licenses by the same authors).
- **Research redistribution:** acceptable with MIT `LICENSE` + NOTICE + paper citation.
- **Production note:** retain chronology in NOTICE; not legal advice.

Attribution: Zamir et al., Restormer, CVPR 2022 (arXiv:2111.09881).

---

## 4. ONNX export

| Field | Value |
|-------|--------|
| File | `vendor/models/restormer-dpdd-single/restormer-dpdd-single.onnx` |
| Bytes | 106,257,660 |
| SHA-256 | `0edc3680ae2b4c8efe0c32ce1e7f60716301a29c20b98298e11e112066d5fb66` |
| Opset / IR | 17 / 8 |
| I/O | `input`/`output` float32 NCHW RGB [0,1], dynamic H/W |
| In-graph | Residual add; **not** clamp |
| External | Reflect-pad ×8, crop, clamp[0,1] (demo.py) |
| Export-safe changes | `einops.rearrange` → reshape/permute only (math-preserving) |
| Graph notes | Softmax×44 (MDTA), MatMul×88, DepthToSpace×3, ~9290 nodes — **no custom ops** |

Scripts: `scripts/restormer/export_restormer.py`, `restormer_arch.py`.

---

## 5. Numerical parity (PyTorch ↔ ORT CPU)

Thresholds used: `maxAbs ≤ 2e-4`, `meanAbs ≤ 2e-5` (measured errors ≪ these).

| Shape | max \|Δ\| | mean \|Δ\| |
|-------|----------:|----------:|
| 64×64 | 4.2e-7 | 4.7e-8 |
| 128×128 | 4.2e-7 | 6.5e-8 |
| 256×256 | 1.1e-6 | 1.5e-7 |
| 384×384 | 3.7e-6 | 5.3e-7 |
| 63×63 (odd) | 3.0e-7 | 4.8e-8 |
| 100×80 | 4.8e-7 | 5.1e-8 |
| 255×241 | 1.3e-6 | 1.7e-7 |

Channel probe maxAbs ≈ 1e-6. No NaN/Inf. **OVERALL PASS** (`parity.json`).

Justified expectation floor: maxAbs ≤ **1e-5**, meanAbs ≤ **1e-6** at ≤384².

---

## 6. ORT Web WASM compatibility

| Check | Result |
|-------|--------|
| Session init (Node) | ~12.5 s |
| Session init (Chromium) | ~10.7 s |
| I/O names | `input` / `output` |
| 128×128 | ~7.5 s, finite |
| 256×256 | ~33 s, finite |
| 384×384 | ~65 s, finite |
| Odd / non-square | 63×63, 100×80 OK (reflect pad) |
| CDN | none |
| Research Worker | INIT + 128 infer + post-cancel infer PASS |
| Browser page | `tests/restormer-wasm-browser.html` PASS |

Raw: `wasm-node.json`, `wasm-browser.json`, `research-worker.json`.

---

## 7. Performance and memory (WASM, 3700U)

| Size | Infer | Approx RSS after |
|------|------:|-----------------:|
| INIT | ~12.6 s | ~443 MB |
| 128² | ~7.5 s | ~442 MB |
| 256² | ~30 s | ~787 MB |
| 384² | ~65 s | ~1.3 GB |
| 512² | ~119 s | ~2.1 GB |

Free RAM remained ≥ ~6 GB during the suite. Worker stayed stable. Browser main thread not used for inference (page runs ORT in-page for research smoke only; production must use a Worker).

Vs NAFNet-w32 @256² WASM (~5 s): Restormer is ~**6× slower** on the same host.

---

## 8. Quality benchmark

**Fixtures:** existing `nafnet-quality` synthetic defocus / soft / motion (Gaussian-style synth defocus ≠ official DPDD optics).  
**Not available:** official DPDD paired test set (not vendored); previously mentioned vehicle photo (not in repo — not fabricated).  
**LPIPS:** not run (no new dependency).

ΔPSNR vs blurred input (256² WASM), Restormer / Unsharp / NAFNet:

| Case | Kind | Restormer Δ | Unsharp Δ | NAFNet Δ |
|------|------|------------:|----------:|---------:|
| landscape defocus r5 | defocus | **−3.21** | +0.06 | +1.98 |
| landscape defocus r8 | defocus | **−2.19** | +0.04 | +1.30 |
| building defocus r5 | defocus | **+1.82** | +0.00 | +1.82 |
| text defocus r5 | defocus | −0.22 | +0.16 | +0.21 |
| texture defocus r8 | defocus | −0.27 | +0.01 | +0.10 |
| realish_img104_soft | soft | **+1.27** | +0.04 | +3.77 |
| photo_img1_motion | motion | −0.28 | +0.07 | +3.86 |
| near-sharp landscape | sharp in | PSNR 29.8 vs GT; meanAbs≈0.024 | — | — |

**Interpretation**

- Softmax graph runs; export is faithful — poor synth-defocus PSNR is **not** an export bug.
- Restormer is trained for **DPDD optical defocus**; LumaTrace synth disks are a different blur family — expect mismatch.
- Gains appear on some structured/soft cases; often loses on mild landscape synth defocus vs even Unsharp.
- Near-sharp inputs are altered (overprocessing risk → future quality gates required).
- NAFNet remains far better on **motion**; Restormer is not a motion replacement.

Visual PNGs: `docs/research/restormer-dpdd/quality/`.

---

## 9. Scripts and npm entries

| Script | Role |
|--------|------|
| `scripts/restormer/verify_checkpoint.py` | `.pth` identity |
| `scripts/restormer/export_restormer.py` | PyTorch → ONNX |
| `scripts/restormer/verify_parity.py` | PT ↔ ORT CPU |
| `scripts/restormer/verify-restormer-wasm.mjs` | Node WASM |
| `scripts/restormer/run-restormer-wasm-browser.mjs` | Chromium WASM |
| `scripts/restormer/node-restormer-research-worker.mjs` | Research Worker |
| `scripts/restormer/verify-restormer-worker.mjs` | Worker smoke |
| `scripts/restormer/run-perf-benchmark.mjs` | Perf / memory |
| `scripts/restormer/run-quality-benchmark.mjs` | Quality compare |

npm: `test:restormer:checkpoint|parity|wasm|browser|worker|perf|quality`

Vendor: `vendor/models/restormer-dpdd-single/` (`LICENSE`, `NOTICE.md`, `MODEL_CARD.md`, `SHA256SUMS`, `.pth`, `.onnx`, arch/export copies).

---

## 10. Remaining risks / next work (not started)

1. Evaluate on **official DPDD** test pairs (license/size permitting) and real camera defocus photos.  
2. Design **quality gates** (near-sharp refusal, clip/artifact checks) before any UI.  
3. Memory coexistence with Upscale + NAFNet; likely **lazy exclusive** Workers.  
4. Softmax/WASM cost — tiling remains **unverified** for Restormer (paper/demo tile ≠ proven full-frame parity).  
5. Production engine registration / UI — **out of scope** for 6.1A.

---

## 11. Completion checklist

1. Checkpoint source + SHA-256 — recorded.  
2. License verdict — MIT with APL→MIT chronology documented; research OK.  
3. ONNX size + SHA-256 — recorded.  
4. Export parity — PASS (≤3.7e-6 @384²).  
5. ORT WASM — PASS (Node + browser + research Worker).  
6. Real inference timings — recorded (§7).  
7. Quality — mixed on current fixtures; DPDD official pending.  
8. Memory/perf — recorded; 512² ≈ 2 min / ~2 GB RSS.  
9. Suitability — **VERIFIED WITH RISKS** for further research integration only.

**Regression:** `npm test` → 78 passed; production NAFNet / Upscale / classical methods not modified.
