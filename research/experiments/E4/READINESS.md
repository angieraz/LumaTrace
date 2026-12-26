# E4 — Sharpening experiment readiness

**Date:** 2026-12-16  
**Scope:** Production UI inspection, parameter ranges, and `soft1_5` dataset check.  
**Production code:** not modified. No new sharpening method was implemented.

---

## Verdict

**READY with a documented scope limitation.**

- **Unsharp Mask** exists in the production UI and can be driven through its real controls.
- All three **proposed Unsharp Mask amount/threshold values are supported** without changing production ranges.
- **Laplacian Sharpening is absent.** It is not in the method registry, HTML, or `core/methods/`. It will **not** be implemented or simulated.
- The basic **Різкість** (`data-method="sharp"`) control is a different `basic-adjust` Laplacian-style path. It is **not** substituted for Laplacian Sharpening.

E4 will run **three Unsharp Mask configurations only**: 10 `soft1_5` inputs × 3 configs = **30** UI runs + **10** unprocessed baselines.

---

## Dataset (`soft1_5`)

Source of truth: `research/manifests/degrade_manifest.json` and `research/data/`.

| Check | Result |
| --- | --- |
| Pristine references | 10 |
| `soft1_5` degraded files | 10, all present |
| Dimensions | every source and reference is **1024×1024** |
| Mapping | each `__soft1_5.png` maps to the matching untagged crop |
| Source ≠ reference | verified for all 10 pairs |

Inputs (alphabetical):

1. `Aerial_view_of_a_forest_road_(Unsplash)__soft1_5.png`
2. `Aerial_view_of_agricultural_fields_in_Punjab,_India__soft1_5.png`
3. `Aerial_view_of_autumn_forest_and_lake_near_Hillerød,_Denmark_(2020)__soft1_5.png`
4. `CSIRO_ScienceImage_11631_Farmland__soft1_5.png`
5. `Drone_Forest_(Unsplash)__soft1_5.png`
6. `Drone_view_of_a_city_(Unsplash)__soft1_5.png`
7. `Drone_view_of_highway_(Unsplash)__soft1_5.png`
8. `Highways_roadways_aerial_photography__soft1_5.png`
9. `Rural_Roads_From_Above_(Unsplash_8XVhIdy9y7k)__soft1_5.png`
10. `Seattle_Downtown_Aerial,_May_2024__soft1_5.png`

Pilot input: **(1)** forest road.

---

## Production UI — Unsharp Mask (verified)

| Item | Value |
| --- | --- |
| Button | `button.method[data-method="unsharp-mask"]` |
| Label | **Unsharp Mask** — Deblurring / Sharpness Restoration card |
| Control panel | `#unsharp-controls` (`unsharpControlsVisible`) |
| Apply | `#apply-method` → `planUiEnhancementSteps('unsharp-mask')` → OpenCV `unsharp-mask` |
| Engine id | `unsharp-mask` (`core/methods/unsharp-mask.js`) |
| Formula | `result = original + amount × thresholded(original − GaussianBlur)` on LAB-L / gray |

### Controls

| Control | Selector | min | max | step | default | Proposed E4 values |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Radius | `#unsharp-radius` | 3 | 9 | 2 (odd) | **5** | **5** (not in the proposal; production default held) |
| Amount | `#unsharp-amount` | 0.1 | 3 | 0.1 | 1 | **1**, **2** |
| Threshold | `#unsharp-threshold` | 0 | 32 | 1 | 2 | **2**, **0** |

Proposed amount 1 / 2 and threshold 2 / 0 are inside the production ranges and land on legal slider steps. **No parameter substitution.**

Radius was unspecified in the E4 proposal. Production default **5** is used for every configuration.

Readers: `LumaTraceApp.readUnsharpParams()` → `{ radius, amount, threshold }`.

---

## Proposed Laplacian Sharpening — not present

Searched:

- `frontend/index.html`: no `data-method="laplacian"`.
- `core/methods/`: no `*laplacian*` module.
- Engine registry: no `laplacian` id.

### Related but distinct: `sharp` / Різкість

| Item | Value |
| --- | --- |
| Button | `button.method[data-method="sharp"]` |
| Label | **Різкість** — Базові методи |
| Control | `#sharpness` min 0 max 100 default 0 |
| Path | `basic-adjust` Laplacian-style boost (`applySharpenToBuffers`); slider 0 is replaced by default 45 in `resolveEnhancementParams` |

This is **not** a registered Laplacian Sharpening method. Per the experiment brief it is **not** run as a stand-in.

Proposed Laplacian strengths 30 / 60 / 100 are therefore **out of scope**.

---

## Verified experiment configurations

| ID | Method | radius | amount | threshold |
| --- | --- | ---: | ---: | ---: |
| `usm_a1_t2` | Unsharp Mask | 5 | 1 | 2 |
| `usm_a2_t2` | Unsharp Mask | 5 | 2 | 2 |
| `usm_a2_t0` | Unsharp Mask | 5 | 2 | 0 |

`usm_a1_t2` is the production Unsharp Mask default (radius 5, amount 1, threshold 2).

---

## Counts

| Item | Count |
| --- | ---: |
| Verified methods | 1 (Unsharp Mask) |
| Configurations | 3 |
| Inputs | 10 |
| UI runs | **30** |
| Unprocessed baselines | **10** |
| Laplacian runs | **0** (method absent) |

---

## Execution plan

1. Pilot: one `soft1_5` image × 3 Unsharp configs, real UI PNG export, 1024×1024, not identical to the degraded baseline, scored vs the pristine crop.
2. If the pilot fails: **stop**. Do not start the full matrix.
3. Full matrix: 10 × 3, resume-safe (`status=ok` + PNG kept). Failures recorded, not silently skipped.
4. Metrics vs the **pristine** reference only.
5. Do not overwrite E1, E2, E3, or `research/data/`.
6. Do not start E5.

**Blockers for the Unsharp-only matrix:** none.  
**Blockers for Laplacian:** method does not exist; scope reduced rather than invented.
