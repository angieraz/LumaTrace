# E2 — CLAHE parameter evaluation (browser automation)

Playwright operates the **real** LumaTrace UI. It does not call `engine.runMethod` from Node and does not change production enhancement code.

## Phase 1 — Readiness (verified)

### Inputs

`research/manifests/degrade_manifest.json` has 10 pristine 1024×1024 references and 16 degradation tags × 10 = 160 degraded files. There is **no dedicated low-contrast / histogram-compress / haze tag**.

RMS contrast (Peli `std(Y)/255`, Rec.601) on `Aerial_view_of_a_forest_road_(Unsplash)` vs its 16 variants:

| Tag | Δ RMS vs pristine | Primary effect |
| --- | ---: | --- |
| dark50 | −0.098 | multiplicative darkening (histogram squeeze) |
| dark30 | −0.059 | multiplicative darkening (histogram squeeze) |
| motion25 | −0.024 | blur |
| defocus5 / soft2_5 | ≈ −0.020 | blur |
| noise_* | **increase** RMS | grain |
| lr2 / lr4 | small drop, **not 1024×1024** | downscale |

`dark30` / `dark50` are **not** reused because E1 used them. They are the only tags that substantially compress contrast. CLAHE’s UI copy is “weak local contrast or uneven illumination.” Blur tags were rejected: substituting them would invent a contrast category that does not exist.

**Selected:** `dark30` and `dark50`. **20** degraded inputs (10 references × 2 tags), all 1024×1024, each mapped to its untagged pristine crop.

### CLAHE UI (unchanged production)

| Control | Selector | Range | Step | Default | Grid values |
| --- | --- | --- | ---: | ---: | --- |
| Clip Limit | `#clip-limit` | 1…40 | 0.5 | 2 | 2, 4, 8 |
| Tile Grid Size | `#tile-grid-size` | 2…16 integer | 1 | 8 | 4, 8, 16 |
| Method button | `.method[data-method="clahe"]` | | | | |

`core/methods/clahe.js`: `clipLimit` min 1 max 40 default 2; `tileGridSize` integer min 2 max 16 default 8. All nine grid points are supported. Production code was **not** modified to force compatibility.

Apply path: click CLAHE → set sliders → `#apply-method` → OpenCV `ensureOpenCv` → `engine.runUiEnhancement`.

### Planned counts

- CLAHE runs: 20 inputs × 9 configs = **180**
- Unprocessed baselines (not CLAHE runs): **20**
- Config ids: `clahe_c{2,4,8}_t{4,8,16}`
- Export names: `{sourceStem}__cfg-{configId}.png`
- Record ids: `{sourceStem}::{configId}` and `{sourceStem}::baseline`

**Blockers:** none after the RMS audit. E1 artefacts are not overwritten (`research/experiments/E2/` only).

## Run

```bash
npm run research:e2
```

Equivalent: `node research/experiments/run-e2.mjs`

Resume: `status=ok` plus a PNG in `restored/` is skipped. Failures stay in the CSV and are retried.

## Scoring

`research/experiments/score_pair.py` → toolkit Wang-2004 SSIM and PSNR vs `research/data/{reference_filename}`. Same script reports Peli RMS, Immerkaer σ, and Y≤5 / Y≥250 clipping on the scored file (exported PNG, or the degraded input for baselines).

Higher RMS contrast is **not** treated as automatically better.
