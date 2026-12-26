# Isolated research toolkit — implementation report

**Date:** 2026-12-16  
**Scope:** Chapter 4 tooling only. No production UI, engine, models, or quality gates were modified.

## Audit (before implementation)

| Finding | Action |
| --- | --- |
| No top-level `research/` toolkit | Created new isolated tree |
| PSNR/SSIM already exist in `scripts/nafnet/metrics.mjs` and Python model-selection scripts (`skimage`) under `scripts/` / `docs/research/` | **Not reused or overwritten.** New toolkit implements documented Wang-2004 SSIM + PSNR so Chapter 4 does not depend on those research-model scripts |
| `scripts/nafnet/prepare-quality-dataset.py` writes `docs/research/nafnet-quality/` | Left untouched |
| Production limits: PNG/JPEG/WEBP; AI Upscale ≤1 MP / side 2048; NAFNet ≤1024 side / 1 MP | Documented in README and degrade manifest |
| README.md still describes Stage 2 (no AI) | Not used as source of truth; not edited |

## Files created

| Path | Role |
| --- | --- |
| `research/lumatrace_research_tools.py` | CLI: degrade, compare, summary, bicubic, visualize |
| `research/requirements.txt` | numpy, Pillow |
| `research/README.md` | User documentation and workflow |
| `research/tests/test_lumatrace_research_tools.py` | Unittest suite (synthetic fixtures) |
| `research/manifests/sources.template.json` | Provenance template (`unknown` allowed) |
| `research/manifests/sources.json` | Credits for the two synthetic demo images |
| `research/raw/`, `degraded/`, `restored/`, `comparisons/`, `metrics/`, `manifests/` | Dataset folders (`.gitkeep`) |
| `research/IMPLEMENTATION_REPORT.md` | This report |

**Modified production files:** none (`frontend/`, `core/`, `vendor/`, `package.json`, app tests, NAFNet, Real-ESRGAN, OpenCV.js, ONNX Runtime, quality gates).

## Architecture and dependencies

- Single Python module, argparse subcommands.
- **NumPy** + **Pillow** only. No OpenCV Python binding, no ONNX, no HTTP.
- Does not import `core/` or `frontend/`.
- Does not restore images. Bicubic is an interpolation **baseline**, not a LumaTrace method.

## Commands

```text
python research/lumatrace_research_tools.py degrade   --src ... --out ... [--crop] [--types] [--seed] [--param overrides]
python research/lumatrace_research_tools.py compare   --ref ... --restored ... --out results.csv [--ref-suffix __hr]
python research/lumatrace_research_tools.py summary   --csv results.csv --out summary.csv [--group-by degradation]
python research/lumatrace_research_tools.py bicubic   --src ... --out ... --scale 4 --tag lr4
python research/lumatrace_research_tools.py visualize --ref ... --degraded ... --restored ... --out ...
```

Default degradations: dark 30/50%; Gaussian noise σ 10/15/25; salt-and-pepper 1/2/5%; motion 15/25 px (angle configurable); defocus r=3/5; Gaussian blur σ 1.5/2.5; bicubic downscale ×2/×4.

## Test results

```text
python -m unittest discover -s research/tests -v
Ran 16 tests in 0.432s
OK
```

Coverage: deterministic degrade; original preservation; dimensions; noise/blur/brightness/resolution; PSNR/SSIM fixtures; matching; missing refs; incompatible sizes; CSV + `mean ± std (n)`; bicubic size; RGB/RGBA alpha.

```text
npm test
Results: 122 passed, 0 failed
```

Production suite unchanged.

## Example generated outputs (CLI verification)

Synthetic 64×64 fixtures only (not photographs; license marked **generated**, URL **unknown**):

- `research/raw/img01.png` (RGB), `research/raw/img02.png` (RGBA)
- `research/degraded/`: 2 reference copies + **32** degraded PNGs (`degrade --seed 42`)
- `research/manifests/degrade_manifest.json`
- Bicubic ×4: `research/restored/img01__lr4__bicubic.png` (64×64 from 16×16)
- `research/metrics/results.csv` — 2 ok pairs (bicubic vs HR `img01.png` / `img02.png`)
- `research/metrics/summary.csv` — group `lr4`
- `research/comparisons/img01__lr4__compare.png` (LR panel nearest-previewed for layout only)

**Same-size LumaTrace restorations were not generated.** The toolkit must not call the app. Unit tests already exercise same-size compare. Chapter 4 restorations still need to be exported by hand into `research/restored/`.

## Known limitations

- Restoration is manual in LumaTrace.
- `compare` refuses silent resize (required for honest ×4 scoring).
- SSIM/PSNR are not a universal quality score.
- Motion kernels of even length sit on an integer grid.
- Existing `docs/research/` datasets were not duplicated or replaced.

## Production isolation — confirmed

No edits to `frontend/index.html`, CSS, JS, `core/` enhancement methods, NAFNet, Real-ESRGAN, OpenCV.js, ONNX Runtime, or quality gates. Academic experiments (real photos, LumaTrace method runs) were **not** started.
