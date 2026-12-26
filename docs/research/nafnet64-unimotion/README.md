# Isolated Stage 5.4A research artifacts — NAFNet-64 UniMotionDeblur

**Not production.** Do not vendor into `vendor/models/` or register in the engine without a later approved stage.

| Path | Role |
|------|------|
| `weights/uniMotionDeblur.pth` | Official HF checkpoint (`params_ema`), MD5 `6c266a96…e55c` |
| `nafnet64-unimotion-plain.onnx` | Self-export plain NAFNet width64, opset 17 |
| `parity.json` | Torch ↔ ORT CPU parity |
| `wasm-smoke.json` | ORT Web 1.31.1 WASM timings |
| `quality/` | Small compare vs GoPro-w32 |

Scripts: `scripts/nafnet64-unimotion/`.
