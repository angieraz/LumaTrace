# E2 results audit

**Date:** 2026-12-16T15:43:42Z  
**Scope:** Validation of `research/experiments/E2/` against `research/manifests/degrade_manifest.json` and `research/data/`.  
**Actions taken:** Independent PSNR/SSIM/photometric recomputation with `research/lumatrace_research_tools.py` on saved exports and baseline inputs. Hash check of E1 artefacts and `research/data` PNGs against `integrity_snapshot.json`.  
**Actions not taken:** No experiment rerun, no production code changes.

---

## 1. Audit verdict

**PASS WITH WARNINGS**

Execution completeness: 180/180 CLAHE records ok; 0 failed in the final set; 20/20 baselines ok. All exports, evidence rows, and PSNR/SSIM recomputes match.

Warnings (not missing-data failures):

- One run (`Drone_view_of_highway_(Unsplash)__dark50::clahe_c8_t4`) first failed with a leftover UI error toast (`18822520`) while `hasProcessed` was still true from the previous config. Resume with a fresh page load succeeded. The harness now waits on `processGeneration` so that stale error state is not accepted. Final records contain only the successful retry.
- Selected inputs are `__dark30` / `__dark50` (histogram squeeze from multiplicative darkening). The manifest has no dedicated low-contrast tag. That choice is documented in `README.md` / `REPORT.md`; it is not silent reuse of E1.

Scientific completeness does not imply CLAHE improved image quality. See `REPORT.md`.

---

## 2. Expected vs actual

| Item | Expected | Actual |
| --- | ---: | ---: |
| CLAHE result records | 180 | 180 (180 ok) |
| Evidence records | 180 | 180 |
| Restored PNGs (ok runs) | 180 | 180 |
| Baseline records | 20 | 20 (20 ok) |
| Unique record IDs | 180 | 180 |
| Duplicate IDs | 0 | 0 |
| Missing source×config pairs | 0 | 0 |
| Extra pairs | 0 | 0 |
| Mapping ok | 180 | 180 |
| Parameter mismatches (ok runs) | 0 | 0 |
| Evidence missing | 0 | 0 |

Configs present: clahe_c2_t4, clahe_c2_t8, clahe_c2_t16, clahe_c4_t4, clahe_c4_t8, clahe_c4_t16, clahe_c8_t4, clahe_c8_t8, clahe_c8_t16.

---

## 3. Reference mapping

Verified mapping (source in selected manifest tags, recorded reference = manifest `reference_filename`, tag matches, source ≠ reference): **180 / 180**. Incorrect: 0.

Independent PSNR of restored vs **pristine** matches the recorded value (below). Recorded scores are not the restored-vs-degraded PSNR.

---

## 4. Export integrity

| Check | Result |
| --- | --- |
| Missing exports among ok rows | 0 |
| Unreadable / shape errors | 0 |
| Valid exports recomputed | 180 |

---

## 5. Metric recomputation

Convention: PSNR \(10\log_{10}(255^2/\mathrm{MSE})\); SSIM Wang 2004 11×11 σ=1.5 K1=0.01 K2=0.03 L=255 mean of RGB. RMS = population std(Y)/255. Immerkaer 1996 Laplacian × \(\sqrt{\pi/2}/6\). Clipping Y≤5 / Y≥250.

**CLAHE exports independently recomputed: 180 / 180.**

| | Max \|recorded − recomputed\| | Rows within tolerance |
| --- | ---: | ---: |
| PSNR (dB) | 4.987e-07 | 180 / 180 (tol 5e-06) |
| SSIM | 4.978e-07 | 180 / 180 (tol 5e-07) |

**Baselines recomputed: 20 / 20** (max PSNR drift 4.970e-07).

---

## 6. Parameters

Each ok evidence record is checked for clipLimit and tileGridSize on the UI sliders, `readClaheParams`, planner step, and recorded fields. Mismatches: 0.

---

## 7. E1 and dataset integrity

E1 `results.json` count: **100** (expected 100). Snapshot files unchanged: **True**. No hash changes vs `integrity_snapshot.json`.

Original degraded inputs and pristine references were scored in place for baselines; they were not overwritten. CLAHE exports live only under `research/experiments/E2/restored/`.

---

## 8. Summary vs records

`summary.csv` is produced by the runner from the same records (sample std, ddof=1). This audit’s configuration table in `REPORT.md` is recomputed from the PNGs. Use the report table for citation; treat runner summary means as operational.

---

## 9. Execution vs research conclusion

- **Execution PASS WITH WARNINGS:** artefact completeness and numerical reproducibility, with the one resumed UI flake and the dark-tag input caveat above.
- **Research conclusion:** see `REPORT.md`. Do not cite CLAHE as a dark-image restorer from execution success alone.

This audit does not modify E1 files or `research/data/`.
