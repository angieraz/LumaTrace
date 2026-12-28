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
<img width="1874" height="819" alt="image" src="https://github.com/user-attachments/assets/6184e7e6-bae8-4e06-8502-9dbc95dcdea8" />

<img width="780" height="419" alt="image" src="https://github.com/user-attachments/assets/564ccb7c-10c6-4011-9461-14dd145f3017" />

### 2. Image enhancement

<img width="779" height="431" alt="image" src="https://github.com/user-attachments/assets/24df9c07-469f-4cb6-8f12-bb99ba24d7d8" />
<img width="779" height="452" alt="image" src="https://github.com/user-attachments/assets/58534f86-a28b-4e57-bfc2-574df0eb7796" />
<img width="779" height="377" alt="image" src="https://github.com/user-attachments/assets/67882683-f017-4e19-8cf5-51ba3c55d286" />
<img width="780" height="530" alt="image" src="https://github.com/user-attachments/assets/fb818369-218b-46c8-b4ad-f8905d489855" />

### 3. Before and After comparison

<img width="779" height="441" alt="image" src="https://github.com/user-attachments/assets/ab50fbe1-c141-4f52-8fad-16d317e13d9c" />
<img width="779" height="361" alt="image" src="https://github.com/user-attachments/assets/964ffa49-ce72-4e38-aa47-d33d95149f61" />

### 4. Enhanced image result

<img width="779" height="484" alt="image" src="https://github.com/user-attachments/assets/4e2619c3-ed6d-460b-89dc-abc02e73c94f" />
<img width="779" height="395" alt="image" src="https://github.com/user-attachments/assets/34a64d71-81c5-42cd-911c-3e34700a5c55" />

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
