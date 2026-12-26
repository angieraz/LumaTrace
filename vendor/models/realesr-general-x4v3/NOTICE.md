# realesr-general-x4v3 (ONNX) — provenance, license, attribution

## Artifact

| Field | Value |
|---|---|
| File | `realesr-general-x4v3.onnx` |
| Size | 4,866,417 bytes |
| SHA-256 | `1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112` |
| Source | https://huggingface.co/CoderViking/realesr-general-x4v3-onnx (revision `c6a9717`) |
| Format | ONNX, IR 8, opset 17, fp32, producer PyTorch 2.8.0 |
| Architecture | SRVGGNetCompact (num_feat 64, num_conv 32, PReLU), native ×4 |
| Input | `input` float32 `[1, 3, height, width]`, NCHW, RGB in [0, 1], dynamic H/W |
| Output | `output` float32 `[1, 3, height_x4, width_x4]`; not clipped in-graph — clamp at the consumer |
| Operators | Add, Constant, Conv, DepthToSpace, PRelu, Resize (71 nodes) |

## Upstream weights

| Field | Value |
|---|---|
| Project | Real-ESRGAN — https://github.com/xinntao/Real-ESRGAN |
| Release | v0.2.5.0, `realesr-general-x4v3.pth` |
| Size | 4,885,111 bytes |
| SHA-256 | `8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292` |

## Verification performed (Stage 4.2A)

1. Downloaded ONNX SHA-256 matches the value recorded in `docs/research/SUPER_RESOLUTION_RESEARCH.md`.
2. Official `.pth` downloaded from the GitHub release; SHA-256 matches the value above.
3. `scripts/sr/verify-model-parity.py` loaded the official `.pth` into SRVGGNetCompact (from the
   vendored `export_realesr.py`) and compared it with this ONNX in onnxruntime: max abs difference
   ≤ 4.0e-6 at 64×64, 37×100 and 17×23. The ONNX therefore carries the official weights.

Files kept alongside the model: `export_realesr.py` (export script from the source repo),
`MODEL_CARD.md` (source repo README), `LICENSE` (Real-ESRGAN BSD-3-Clause).

## License

BSD 3-Clause License — Copyright (c) 2021, Xintao Wang. Full text in `LICENSE`.

## Attribution

Real-ESRGAN: Xintao Wang, Liangbin Xie, Chao Dong, Ying Shan. "Real-ESRGAN: Training Real-World
Blind Super-Resolution with Pure Synthetic Data." ICCV Workshops, 2021.
ONNX export re-packaged by CoderViking (Hugging Face), BSD-3-Clause inherited from Real-ESRGAN.
