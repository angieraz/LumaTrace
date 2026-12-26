---
license: mit
library_name: onnx
tags:
  - onnx
  - deblurring
  - nafnet
  - gopro
  - image-to-image
---

# nafnet-gopro-w32 — ONNX export (NCHW, opset 17)

Self-export of **NAFNet-GoPro-width32** from the official Megvii pretrained
checkpoint listed in [NAFNet `docs/GoPro.md`](https://github.com/megvii-research/NAFNet/blob/main/docs/GoPro.md).

## I/O

- `input` → `output`: float32 NCHW RGB, values in **[0, 1]**
- Spatial size unchanged; **H and W must be multiples of 16** (pad then crop)
- Dynamic `height` / `width` axes

## Reproduce

```text
python scripts/nafnet/export_nafnet.py NAFNet-GoPro-width32.pth nafnet-gopro-w32.onnx
python scripts/nafnet/verify_nafnet.py NAFNet-GoPro-width32.pth nafnet-gopro-w32.onnx
```

See `NOTICE.md` for SHA-256 hashes, license, and parity numbers.
