---
license: mit
library_name: onnx
tags:
  - onnx
  - deblurring
  - defocus
  - restormer
  - dpdd
  - image-to-image
---

# restormer-dpdd-single — ONNX export (NCHW, opset 17)

Self-export of **Restormer Single-Image Defocus Deblurring** from the official
`single_image_defocus_deblurring.pth` (GitHub release v1.0).

**Research artifact only** — not registered in the LumaTrace production engine.

## I/O

- `input` → `output`: float32 NCHW RGB, values in **[0, 1]**
- Spatial size unchanged; **H and W must be multiples of 8** (reflect-pad then crop)
- Dynamic `height` / `width` axes
- Clamp output to `[0, 1]` in the consumer (as in Restormer `demo.py`)

## Reproduce

```text
python scripts/restormer/verify_checkpoint.py
python scripts/restormer/export_restormer.py \
  vendor/models/restormer-dpdd-single/single_image_defocus_deblurring.pth \
  vendor/models/restormer-dpdd-single/restormer-dpdd-single.onnx
python scripts/restormer/verify_parity.py \
  vendor/models/restormer-dpdd-single/single_image_defocus_deblurring.pth \
  vendor/models/restormer-dpdd-single/restormer-dpdd-single.onnx
node scripts/restormer/verify-restormer-wasm.mjs
```

See `NOTICE.md` for SHA-256 hashes, license chronology, and attribution.
