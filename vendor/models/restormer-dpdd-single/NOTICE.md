# restormer-dpdd-single — provenance, license, attribution

## Artifact (ONNX export)

| Field | Value |
|---|---|
| File | `restormer-dpdd-single.onnx` |
| Size | 106,257,660 bytes |
| SHA-256 | `0edc3680ae2b4c8efe0c32ce1e7f60716301a29c20b98298e11e112066d5fb66` |
| Format | ONNX IR 8, opset 17, fp32, producer PyTorch |
| Architecture | Restormer DPDD Single (`dim=48`, blocks `[4,6,6,8]`, heads `[1,2,4,8]`, `WithBias`, `dual_pixel_task=False`) |
| Input | `input` float32 `[1, 3, height, width]`, NCHW RGB in **[0, 1]**, dynamic H/W |
| Output | `output` float32 same spatial size; residual add in-graph; **clamp [0,1] at consumer** |
| Padding | Caller must **reflect-pad** H/W to multiples of **8**, then crop (Restormer `demo.py`) |
| Notable ops | Softmax×44 (MDTA), MatMul, DepthToSpace×3, Conv, Gelu(Erf), … (~9290 nodes) |

## Upstream checkpoint (original pretrained)

| Field | Value |
|---|---|
| Project | [swz30/Restormer](https://github.com/swz30/Restormer) |
| Paper | Zamir et al., *Restormer: Efficient Transformer for High-Resolution Image Restoration*, CVPR 2022 |
| Task | **Single-Image Defocus Deblurring (DPDD)** — not motion, not dual-pixel |
| Filename | `single_image_defocus_deblurring.pth` |
| Official URL | `https://github.com/swz30/Restormer/releases/download/v1.0/single_image_defocus_deblurring.pth` |
| Release | GitHub `v1.0` (`b19fa6e` tag era; assets published 2022-03-30) |
| `.pth` size | 104,700,429 bytes |
| `.pth` SHA-256 | `7dce451f33f8f5e0faf7c4e3996e5dcc1bd425ecd1ada99b0f9750e490fd4c9e` |
| Checkpoint | `{'params': …}` — **494** tensors; `strict=True` into DPDD Single layout |
| Identity checks | `patch_embed` `(48,3,3,3)`; `output` `(3,96,3,3)`; **no** `skip_conv` (dual-pixel absent) |

YAML config pin: `Defocus_Deblurring/Options/DefocusDeblur_Single_8bit_Restormer.yml`  
Architecture file pin: `basicsr/models/archs/restormer_arch.py` @ `8b1d498826ea8eeafcef794a6c75f34e3a9de7df`  
Repo HEAD used for license: `68dc6ac472db26f16361150cb7a96a1bc87da93f` (2025-10-23, “MIT License”)

## License history and redistribution verdict

| Period | LICENSE.md |
|---|---|
| 2021-12-10 → 2025-10-22 | Academic Public License (non-commercial) — commit `fc8ea638…` |
| 2025-10-23 → present | **MIT** — commit `68dc6ac…` by copyright holder Syed Waqas Zamir |

- Pretrained weights were published on GitHub Releases **v1.0** (2022) alongside the code; **no separate weights-only license file** was found.
- The copyright holder later relicensed the repository to MIT. Community redistributions (e.g. mlx-community) treat Restormer weights as MIT with commercial rights, contrasting MPRNet/MIRNet Academic licenses by the same authors.
- **Research verdict:** redistribution with attribution under MIT is sufficiently established for Stage 6.1A verification.
- **Production caution:** document the APL→MIT chronology; retain `LICENSE` + `NOTICE.md` + paper citation. No separate restrictive weight TOU was located. This is not legal advice.

## Export provenance

| Field | Value |
|---|---|
| Script | `scripts/restormer/export_restormer.py` + `restormer_arch.py` (export-safe reshape/permute; no einops) |
| Tooling | PyTorch 2.9.0+cpu, `torch.onnx.export` (`dynamo=False`), opset 17, constant folding on |
| Dummy | 128×128 (dynamic axes for H/W) |

## Attribution

```
@inproceedings{Zamir2021Restormer,
  title={Restormer: Efficient Transformer for High-Resolution Image Restoration},
  author={Syed Waqas Zamir and Aditya Arora and Salman Khan and Munawar Hayat
          and Fahad Shahbaz Khan and Ming-Hsuan Yang},
  booktitle={CVPR},
  year={2022}
}
```

Copyright (c) 2022 Syed Waqas Zamir and contributors — MIT License (see `LICENSE`).
