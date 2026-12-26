---
license: mit
library_name: pytorch
tags:
  - deblurring
  - motion-blur
  - fsnet
  - gopro
  - image-to-image
---

# fsnet / gopro.pkl — official motion-deblurring checkpoint

Unmodified `models/gopro.pkl` from the author’s [official Drive folder](https://drive.google.com/drive/folders/1bZb9L660t4jL2wAqr23iTg6eyAnCuUBt?usp=sharing).

**Research artifact only** — not registered in the LumaTrace production engine. No ONNX in this stage.

## I/O (official `eval.py`)

- Input: float32 NCHW RGB **[0, 1]**
- Reflect-pad H and W to multiples of **8**, run `FSNet`, take **output[2]**, crop to original H×W
- Clamp **[0, 1]** in the consumer before 8-bit save
- Three-scale outputs exist; only the full-resolution tensor is the result

## Reproduce

```text
python scripts/fsnet/verify_checkpoint.py
python scripts/fsnet/smoke_infer.py
node tests/fsnet-checkpoint-verify.mjs
```

See `NOTICE.md` for SHA-256, Drive file id, and the DPDD weight gap.
