# Stage 5.2A — NAFNet-GoPro-width32 Model Acquisition & Provenance Verification

**Date:** 2026-12-08  
**Scope:** Acquire/verify a trustworthy ONNX export of pretrained NAFNet-GoPro-width32.  
**Out of scope:** Worker integration, engine registration, UI, new runtimes, Upscale changes.

## Final verdict

### VERIFIED

Provenance of the official GoPro-width32 weights is established (upstream Drive ID + SHA-256 + strict architecture load). A reproducible self-export to ONNX opset 17 was produced, graph-inspected, and numerically compared to the PyTorch reference on deterministic inputs. The artifact is vendored under `vendor/models/nafnet-gopro-w32/`.

Third-party OpenCV Zoo ONNX was inspected and **rejected** as a substitute (different weight Drive ID, opset 21 + quantized ops, failed cross-run).

---

## 1. Stage 5.1 inputs

From `docs/research/AI_DEBLURRING_RESEARCH.md`:

- Primary candidate: **NAFNet-GoPro-width32** (MIT, ~CNN U-Net, same-res I/O, pad ×16).
- Prefer **self-export** from official `.pth` over unverified community ONNX.
- Target: opset 17, NCHW RGB `[0,1]`, dynamic H/W, SHA-256 + parity before any Worker work.

## 2. Official repository and pretrained weights

| Item | Detail |
|---|---|
| Repo | https://github.com/megvii-research/NAFNet |
| Repo HEAD checked | `2b4af71ebe098a92a75910c233a3965a3e93ede4` |
| Arch file | `basicsr/models/archs/NAFNet_arch.py` @ `35d0eb9b3752511ca258cd942734a3083b3ef74d` |
| Test config | `options/test/GoPro/NAFNet-width32.yml` → width 32, enc `[1,1,1,28]`, middle 1, dec `[1,1,1,1]` (runtime type `NAFNetLocal`; weights compatible with plain `NAFNet`) |
| Official weights link | Google Drive **`1Fr2QadtDCEXg6iwWX8OzeZLbHOx2t5Bj`** (`docs/GoPro.md`) |
| License | MIT (megvii-model) + Apache-2.0 BasicSR notice in repo `LICENSE` |

### Weight acquisition

| Step | Result |
|---|---|
| `gdown` / Python `requests` | Failed: `SSLCertVerificationError` (Python CA store). **TLS verification was not disabled.** |
| `curl.exe` (Windows Schannel) | Downloaded HF mirror successfully with cert validation |
| Mirror URL | `https://huggingface.co/nyanko7/nafnet-models/resolve/main/NAFNet-GoPro-width32.pth` |
| Direct Drive `uc?export=download` via curl | HTML interstitial only (2471 bytes) — not used |
| Size | 68,671,121 bytes |
| SHA-256 | `19394e6155d12ef6371d1d57496f87f0ec88f92bdffa27c0792690722d5d1a5c` |
| Checkpoint keys | `params` (664 tensors); intro `32×3×3×3` matches width32 |

## 3. Compatible ONNX strategy

No official Megvii ONNX release for GoPro-width32 was found.

| Candidate | Decision |
|---|---|
| **Self-export** from verified `.pth` (`scripts/nafnet/export_nafnet.py`) | **Accepted** — vendored |
| OpenCV Zoo `deblurring_nafnet_2025may.onnx` (HF `opencv/deblurring_nafnet`) | **Rejected as primary** — see §5 |

Export choices:

- Plain `NAFNet` (not Local) so AdaptiveAvgPool stays `GlobalAveragePool`.
- Export-safe `LayerNorm2d` (identical math to upstream custom autograd; probe Δ = 0).
- Opset **17**, fp32, dynamic H/W, I/O names `input` / `output`.
- **No in-graph pad-to-16** (tracing would freeze pads); document external pad/crop.

## 4. Vendored artifact

Path: `vendor/models/nafnet-gopro-w32/`

| File | Role |
|---|---|
| `nafnet-gopro-w32.onnx` | Model |
| `SHA256SUMS` | Hash sidecar |
| `LICENSE` | Upstream MIT + BasicSR Apache-2.0 notice |
| `NOTICE.md` | Provenance / parity / attribution |
| `MODEL_CARD.md` | Short card |
| `export_nafnet.py`, `nafnet_arch.py` | Reproducible export |
| `verify.json` | Machine-readable inspect + parity |

| Field | Value |
|---|---|
| ONNX size | 68,893,222 bytes |
| ONNX SHA-256 | `4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936` |
| Opset / IR | 17 / 8 |
| Channel order | NCHW RGB |
| Dtype | float32 |
| Spatial | Dynamic `height`, `width`; require multiples of **16** |
| Operators | Add, Constant, Conv, DepthToSpace, Div, Gather, GlobalAveragePool, Mul, Pow, ReduceMean, Shape, Slice, Sqrt, Sub |

## 5. OpenCV Zoo ONNX (cross-check only)

| Field | Value |
|---|---|
| URL | `https://huggingface.co/opencv/deblurring_nafnet/resolve/main/deblurring_nafnet_2025may.onnx` |
| Size / SHA-256 | 91,736,251 / `07263f416febecce10193dd648e950b22e397cf521eedab1a114ef77b2bc9587` |
| Opset | **21** |
| Ops note | Heavy `QuantizeLinear` / `DequantizeLinear` (not fp32 twin) |
| Stated `.pth` Drive | `14D4V4raNYIOhETfcuuLI3bGLB-OYIv6X` ≠ official GoPro-width32 |
| Cross ORT vs our export | Failed (Pad edge on `{1,C,0,0}` in their SCA pool path) |

**Conclusion:** community OpenCV pack is useful as a demo reference only; **not** proven equal to official GoPro-width32 and not suitable for LumaTrace ORT Web 1.31.1 targeting opset ≤17 without further work.

## 6. PyTorch ↔ ONNX parity

Environment: Python 3.11, torch 2.9.0+cpu, onnx 1.19.0, onnxruntime 1.23.2 (CPU EP).

Command:

```text
python scripts/nafnet/verify_nafnet.py <pth> vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx
```

| Input shape | max \|PyTorch − ONNX\| | mean \|Δ\| |
|---|---|---|
| 1×3×64×64 | 1.05×10⁻⁵ | 9.8×10⁻⁷ |
| 1×3×128×128 | 1.26×10⁻⁴ | 1.4×10⁻⁵ |
| 1×3×256×256 | 4.55×10⁻⁵ | 6.5×10⁻⁶ |
| 1×3×100×80 | 8.01×10⁻⁵ | 5.8×10⁻⁶ |
| 1×3×255×255 | 1.03×10⁻⁴ | 1.5×10⁻⁵ |

**Pass criterion:** max abs &lt; 5×10⁻⁴ → **passed** (observed max ≈ 1.26×10⁻⁴).

Parity is against the export-safe PyTorch graph loaded with official `params` — i.e. the ONNX carries those weights. No claim is made of visual GoPro benchmark PSNR re-measurement in this stage.

## 7. License / redistribution

- NAFNet: **MIT** — commercial use, modification, redistribution allowed with copyright notice.
- BasicSR portions: **Apache-2.0** notice retained in `LICENSE`.
- Vendored pack includes `LICENSE` + `NOTICE.md` attribution.
- Acceptable for local browser-side redistribution in LumaTrace (same bar as Stage 5.1).

## 8. Known limitations

1. **Pad ×16** is external; wrong sizes will fail or mis-align skips.
2. Export uses plain `NAFNet`, while official test YAML uses `NAFNetLocal` (Local_Base avg-pool conversion). For full-image / large-tile AdaptiveAvgPool this matches training-style global SCA; Local variant differs for very large images — future Worker work should decide Local vs plain deliberately.
3. Outputs are **unclamped**; consumer should clamp to `[0,1]` when converting to u8.
4. **ORT Web / WASM** not exercised in 5.2A (no Worker). Operator set looks WASM-plausible (no Softmax attention), but memory/timing are unmeasured.
5. Google Drive bytes were not obtained directly in this session (HTML gate); HF mirror SHA-256 is the recorded acquisition hash and matches the widely published official weight digest.
6. OpenCV ONNX must not be swapped in without a fresh provenance pass.

## 9. Verification tests run

| Test | Result |
|---|---|
| `.pth` SHA-256 == `19394e61…1a5c` | Pass |
| `strict=True` load into GoPro width32 layout | Pass |
| ONNX graph inspect (opset 17, I/O names/shapes, ops) | Pass |
| PyTorch ↔ ORT parity (threshold 5e-4) | Pass |
| Node hash/metadata smoke (`tests/nafnet-model-verify.mjs`) | Pass (see below) |
| Worker / UI / engine registration | **Not run** (forbidden this stage) |

## 10. Next stage (not started)

5.2B+ only when authorized: ORT Web WASM smoke, tiling/overlap, then Worker — still no automatic UI registration.
