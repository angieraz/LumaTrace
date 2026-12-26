# E4 results audit

**Date:** 2026-12-16T21:57:17Z  
**Scope:** Validation of `research/experiments/E4/` against `research/manifests/degrade_manifest.json` and `research/data/`.  
**Actions taken:** Independent PSNR/SSIM/photometric recomputation with `research/lumatrace_research_tools.py` on saved exports and baseline inputs. Hash check of E1/E2/E3 artefacts and `research/data` PNGs against `integrity_snapshot.json`.  
**Actions not taken:** No experiment rerun, no production code changes, no invented Laplacian method.

---

## 1. Audit verdict

**PASS**

Execution completeness: 30/30 sharpen records ok; 0 failed; 10/10 baselines ok.

No completeness warnings.

Scientific completeness does not imply Unsharp Mask improved image quality. See `REPORT.md`. Higher Tenengrad is not restored detail.

---

## 2. Expected vs actual

| Item | Expected | Actual |
| --- | ---: | ---: |
| Sharpen result records | 30 | 30 (30 ok) |
| Evidence records | 30 | 30 |
| Restored PNGs (ok runs) | 30 | 30 |
| Baseline records | 10 | 10 (10 ok) |
| Unique record IDs | 30 | 30 |
| Duplicate IDs | 0 | 0 |
| Missing source×config pairs | 0 | 0 |
| Extra pairs | 0 | 0 |
| Mapping ok | 30 | 30 |
| Parameter mismatches | 0 | 0 |
| Evidence missing | 0 | 0 |
| Identical to degraded | 0 | 0 |
| Unexpected restored PNGs | 0 | 0 |

Configs: usm_a1_t2, usm_a2_t2, usm_a2_t0 (Unsharp Mask only; Laplacian absent).

---

## 3. Reference mapping

Verified: **30 / 30**. Incorrect: 0.

Scoring is against pristine references, never against the `soft1_5` input.

---

## 4. Export integrity

| Check | Result |
| --- | --- |
| Missing exports among ok rows | 0 |
| Unreadable / shape errors | 0 |
| Valid exports recomputed | 30 |
| Identical to degraded input | 0 |

---

## 5. Metric recomputation

PSNR \(10\log_{10}(255^2/\mathrm{MSE})\); SSIM Wang 2004 11×11 σ=1.5 K1=0.01 K2=0.03 L=255. Photometric: Peli RMS, Immerkaer σ, Tenengrad, p5–p95, clipping.

**Exports recomputed: 30 / 30.**

| | Max \|recorded − recomputed\| | Rows within tolerance |
| --- | ---: | ---: |
| PSNR (dB) | 4.982e-07 | 30 / 30 (tol 5e-06) |
| SSIM | 4.230e-07 | 30 / 30 (tol 5e-07) |

**Baselines recomputed: 10 / 10** (max PSNR drift 4.511e-07).

---

## 6. Parameters

Ok evidence records checked against the intended UI parameters (radius 5; amount 1 or 2; threshold 2 or 0). Mismatches: 0.

---

## 7. E1 / E2 / E3 / dataset integrity

E1 `results.json` count: **100** (expected 100). E2: **180** (expected 180). E3: **100** (expected 100). Snapshot unchanged: **True**. No hash changes vs `integrity_snapshot.json`.

The E4 pilot lives under `E4/pilot/` and is not mixed into this matrix.

---

## 8. Execution vs research conclusion

- **Execution PASS:** artefact completeness and numerical reproducibility.
- **Research conclusion:** see `REPORT.md`. Do not treat higher Tenengrad as proof of restored detail.
- **Visual artifacts:** inspected (three representative 256×256 crops; grades are qualitative, not a numeric threshold).

This audit does not modify E1, E2, E3, or `research/data/`.
