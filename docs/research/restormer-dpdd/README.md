# Restormer DPDD Single — research artifacts (Stage 6.1A)

Raw measurements and scripts for the Restormer single-image defocus verification.

| File | Description |
|------|-------------|
| `checkpoint-verify.json` | Official `.pth` identity |
| `parity.json` | PyTorch ↔ ORT CPU parity |
| `wasm-node.json` | ORT Web 1.31.1 WASM (Node) |
| `wasm-browser.json` | Chromium WASM |
| `research-worker.json` | Dedicated research Worker smoke |
| `perf.json` | Init / infer / RSS @ 128–512 |
| `quality.json` | Restormer vs Unsharp vs NAFNet on fixtures |
| `quality/*.png` | Visual comparisons |

Model files live under `vendor/models/restormer-dpdd-single/`.

See `../RESTORMER_DPDD_VERIFICATION.md` for the Stage 6.1A report and verdict.
