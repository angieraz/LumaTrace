# LumaTrace

**LumaTrace** is an intelligent image analysis and enhancement system.

Stage 1 delivered a locally runnable browser prototype.  
Stage 2 adds an extensible **enhancement engine** (method registry, processing pipeline, standardized results) while preserving the existing UI and algorithms.

## Architecture

```
frontend/   UI (HTML, CSS, interaction wiring)
core/       Image I/O, analysis, enhancement engine, export
scripts/    Local Node static server (no extra dependencies)
tests/      Automated Node + browser smoke checks
docs/       Architecture notes and Stage 2 audit
```

Processing remains fully client-side. There is no backend and no AI runtime in this stage.

### Enhancement engine (Stage 2)

- **Method interface** — id, metadata, per-method parameters, validation, `process(frame, params)`
- **Registry** — register / get / list / validate / compatibility checks
- **Pipeline** — run ordered steps, preserve the original image, return `ProcessingResult`
- **Built-ins** — existing brightness / contrast / saturation / sharp / balanced / auto mapped into the registry

New algorithms later = register a new method. No pipeline rewrite required.

## Launch

Requirements: Node.js 18+ and a modern browser.

```bash
# from the project root
npm start
# open http://localhost:4173/frontend/
```

`npm start` runs the local server at `scripts/dev-server.mjs` (Node built-ins only — no `npx serve`).

Alternative:

```bash
python -m http.server 4173
# open http://localhost:4173/frontend/
```

Serve from the **project root** so `frontend/` can load `core/`.

## Tests

```bash
npm test
npm run test:browser
```

- `npm test` — structure, Stage 1 regression, registry, pipeline, results, local server
- `npm run test:browser` — Chromium smoke (upload → analyze → enhance → compare → export)

## Implemented functionality

- LumaTrace UI with sidebar navigation
- PNG / JPEG / WEBP upload (picker + drag-and-drop)
- Statistical brightness / contrast / saturation analysis and recommendation
- Enhancement methods via the engine (`basic-adjust` preserves Stage 1 behaviour)
- Before/After split and side-by-side comparison
- PNG / JPEG / WEBP export with quality control
- Responsive layout
- Local dependency-free development server

## Screenshots

The following screenshots demonstrate the LumaTrace workflow using a sample image.

### 1. Original image and quality analysis

![Image analysis](docs/screenshots/01-analysis.png)

### 2. Image enhancement

![Image enhancement](docs/screenshots/02-enhancement.png)

### 3. Before and After comparison

![Before and After comparison](docs/screenshots/03-comparison.png)

### 4. Enhanced image result

![Enhanced image result](docs/screenshots/04-result.png)

## Technical limitations

- Analysis uses basic pixel statistics, not advanced computer vision or AI.
- Sharpness only boosts local contrast; it does not restore lost information.
- No PSNR / SSIM yet (needs a reference-image workflow).
- No neural restoration / upscaling.
- Web Workers are not enabled yet (see `docs/architecture.md`).
- Large images with sharpening can still block the main thread briefly.

## Future development direction

1. Add traditional algorithms as independent registered methods.
2. Optional multi-step pipelines exposed in the UI.
3. OffscreenCanvas Worker offload for `workerCapable` methods.
4. AI restoration / upscaling behind the same method interface.
5. Reference-based evaluation (PSNR, SSIM).

## License / academic context

Educational prototype for image quality improvement methods and tools.
