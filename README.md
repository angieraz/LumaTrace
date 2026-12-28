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
<img width="1471" height="814" alt="image" src="https://github.com/user-attachments/assets/8cdce65b-a416-4919-b81e-6fdff2fd8a51" />
<img width="1486" height="818" alt="image" src="https://github.com/user-attachments/assets/b739446c-d9d1-4ffa-a568-1704a368b916" />

### 2. Image enhancement
<img width="1477" height="796" alt="image" src="https://github.com/user-attachments/assets/5b9964cd-5971-4910-b260-b0b624f1ab49" />
<img width="1480" height="795" alt="image" src="https://github.com/user-attachments/assets/6e61411e-5550-47aa-bd7f-7c1150ce8efb" />
<img width="1483" height="667" alt="image" src="https://github.com/user-attachments/assets/68d97445-3ab5-47fa-b263-f3cce4e87e8e" />

### 3. Before and After comparison
<img width="1473" height="818" alt="image" src="https://github.com/user-attachments/assets/9af95aba-6101-48e3-8e90-14b8ebacab1c" />
<img width="1478" height="688" alt="image" src="https://github.com/user-attachments/assets/c1a5e9dd-dbd0-44ad-8c8b-e9318870b538" />
<img width="1477" height="707" alt="image" src="https://github.com/user-attachments/assets/3a72c08c-4937-4676-9cfa-39572db31a35" />
<img width="1479" height="422" alt="image" src="https://github.com/user-attachments/assets/a0cf2b4a-5a2b-47b1-a4ae-888f530e1c3f" />

### 4. Enhanced image result
<img width="1490" height="856" alt="image" src="https://github.com/user-attachments/assets/42c53804-3ed0-44df-933a-1df65dd3402e" />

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
