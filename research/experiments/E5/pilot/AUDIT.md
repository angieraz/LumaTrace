# E5 results audit (pilot)

**Date:** 2026-12-18T17:44:56Z  
**Verdict:** PASS

| Check | Result |
| --- | --- |
| Expected images | 1 |
| AI records ok | 1 |
| Bicubic records ok | 1 |
| Duplicate ids | 0 |
| PSNR recomputed within 5e-06 | 2 / 2 (max drift 2.118e-07) |
| SSIM recomputed within 5e-07 | 2 / 2 (max drift 2.112e-07) |
| Output size | 1024×1024 required |
| E1–E4 and research/data hashes | True |

Problems: none

Scoring used `lumatrace_research_tools.py` against the pristine reference. No production file was modified. This audit does not rank perceptual quality.
