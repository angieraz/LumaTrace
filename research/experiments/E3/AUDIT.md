# E3 results audit

**Date:** 2026-12-16T16:21:05Z  
**Scope:** Validation of `research/experiments/E3/` against `research/manifests/degrade_manifest.json` and `research/data/`.  
**Actions taken:** Independent PSNR/SSIM/photometric recomputation with `research/lumatrace_research_tools.py` on saved exports and baseline inputs. Hash check of E1/E2 artefacts and `research/data` PNGs against `integrity_snapshot.json`.  
**Actions not taken:** No experiment rerun, no production code changes.

---

## 1. Audit verdict

**PASS**

Execution completeness: 100/100 denoise records ok; 0 failed; 20/20 baselines ok.

No completeness warnings.

Scientific completeness does not imply denoising improved image quality. See `REPORT.md`.

---

## 2. Expected vs actual

| Item | Expected | Actual |
| --- | ---: | ---: |
| Denoise result records | 100 | 100 (100 ok) |
| Evidence records | 100 | 100 |
| Restored PNGs (ok runs) | 100 | 100 |
| Baseline records | 20 | 20 (20 ok) |
| Unique record IDs | 100 | 100 |
| Duplicate IDs | 0 | 0 |
| Missing source×config pairs | 0 | 0 |
| Extra pairs | 0 | 0 |
| Mapping ok | 100 | 100 |
| Parameter mismatches | 0 | 0 |
| Evidence missing | 0 | 0 |
| Unexpected restored PNGs | 0 | 0 |

Configs: median_k3, median_k5, gaussian_5x5, bilateral_light, bilateral_strong.

---

## 3. Reference mapping

Verified: **100 / 100**. Incorrect: 0.

---

## 4. Export integrity

| Check | Result |
| --- | --- |
| Missing exports among ok rows | 0 |
| Unreadable / shape errors | 0 |
| Valid exports recomputed | 100 |

---

## 5. Metric recomputation

PSNR \(10\log_{10}(255^2/\mathrm{MSE})\); SSIM Wang 2004 11×11 σ=1.5 K1=0.01 K2=0.03 L=255.

**Exports recomputed: 100 / 100.**

| | Max \|recorded − recomputed\| | Rows within tolerance |
| --- | ---: | ---: |
| PSNR (dB) | 4.952e-07 | 100 / 100 (tol 5e-06) |
| SSIM | 4.964e-07 | 100 / 100 (tol 5e-07) |

**Baselines recomputed: 20 / 20** (max PSNR drift 3.562e-07).

---

## 6. Parameters

Ok evidence records checked against the intended UI parameters. Mismatches: 0.

---

## 7. E1 / E2 / dataset integrity

E1 `results.json` count: **100** (expected 100). E2 `results.json` count: **180** (expected 180). Snapshot unchanged: **True**. No hash changes vs `integrity_snapshot.json`.

The Stage 1 E3 pilot lives under `E3/pilot/` and is not mixed into this matrix.

---

## 8. Execution vs research conclusion

- **Execution PASS:** artefact completeness and numerical reproducibility.
- **Research conclusion:** see `REPORT.md`. Do not treat a lower Immerkaer σ as better quality.

This audit does not modify E1, E2, or `research/data/`.
