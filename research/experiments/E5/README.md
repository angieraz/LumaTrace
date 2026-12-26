# E5 — AI Upscale ×4 vs Bicubic

Readiness: [`READINESS.md`](READINESS.md).

The full 10-image matrix is in this directory. Audit verdict **PASS**. The forest-road pilot in [`pilot/`](pilot/) was copied in and was not rerun.

```bash
npm run research:e5:pilot
npm run research:e5
```

Scores are PSNR and SSIM against the pristine 1024×1024 crop. Sharpness and noise are not compared across resolutions.
