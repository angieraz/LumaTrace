# E6 results audit (full)

**Date:** 2026-12-18T20:44:43Z  
**Verdict:** PASS

| Check | Result |
| --- | --- |
| Expected records | 30 |
| Accepted | 30 |
| Rejected | 0 |
| Failed | 0 |
| Duplicate ids | 0 |
| Restoration PSNR recomputed within 5e-06 | 30 / 30 (max drift 4.813e-07) |
| Restoration SSIM recomputed within 5e-07 | 30 / 30 (max drift 4.947e-07) |
| Integrity hashes unchanged | True |
| Output size | 1024×1024 required for accepted PNGs |

Problems: none

Scoring used `lumatrace_research_tools.py` against the matching pristine reference. Rejected records were kept without fabricated PNGs. This audit does not rank perceptual quality.

Visual inspection of the generated crops was completed after this numerical check and is recorded in `visual_assessment.json`. It does not change the technical verdict.
