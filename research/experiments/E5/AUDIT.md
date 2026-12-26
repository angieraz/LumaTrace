# E5 results audit (full)

**Date:** 2026-12-18T18:23:20Z  
**Verdict:** PASS

| Check | Result |
| --- | --- |
| Expected images | 10 |
| AI records ok | 10 |
| Bicubic records ok | 10 |
| Duplicate ids | 0 |
| PSNR recomputed within 5e-06 | 20 / 20 (max drift 4.983e-07) |
| SSIM recomputed within 5e-07 | 20 / 20 (max drift 4.954e-07) |
| Output size | 1024×1024 required |
| E1–E4 and research/data hashes | True |

Problems: none

Scoring used `lumatrace_research_tools.py` against the pristine reference. No production file was modified. This audit does not rank perceptual quality.
