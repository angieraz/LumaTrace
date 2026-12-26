# LumaTrace Architecture (Stage 2)

## Purpose

LumaTrace is an intelligent image analysis and enhancement system.  
Stage 2 establishes a stable enhancement **engine**: method interface, registry, sequential pipeline, and standardized results — without adding new algorithms or AI.

## Layout

```
LumaTrace_photo/
├── frontend/                 # Presentation (HTML/CSS/UI wiring)
│   ├── index.html
│   ├── css/app.css
│   └── js/app.js
├── core/
│   ├── image-io.js           # Upload validation / object URLs
│   ├── analysis.js           # Statistical metrics + recommendation
│   ├── enhance.js            # Low-level Stage 1 operations (kept)
│   ├── export.js             # Download helpers
│   ├── image-frame.js        # Frame abstraction (canvas | buffer)
│   ├── result.js             # Standardized ProcessingResult
│   ├── registry.js           # Method registry
│   ├── pipeline.js           # Sequential step runner
│   ├── methods/builtin.js    # Registers existing methods
│   └── engine.js             # Facade + UI preset mapping
├── scripts/dev-server.mjs    # Local static server (no npm deps)
├── tests/
├── docs/
└── README.md
```

## Image data flow

1. File → validate → `HTMLImageElement` (`state.original`)
2. Analysis samples a downscaled canvas copy
3. UI method selection → `planUiEnhancementSteps` → pipeline steps
4. Engine clones a frame from the original and runs the pipeline
5. Final canvas stored as `state.processed` (original untouched)
6. Export reads the processed canvas only

## Enhancement method interface

Each registered method provides:

| Field | Role |
| --- | --- |
| `id` | Unique string key |
| `name` / `description` | UI / docs metadata |
| `category` | `tone`, `color`, `detail`, `composite`, `meta`, … |
| `parameters` | Per-method parameter schema (not forced identical) |
| `defaults` | Default parameter values |
| `validateParams(params)` | Input validation → `{ ok, errors, params }` |
| `isCompatible(imageInfo)` | Optional input capability check |
| `process(frame, params, context)` | Returns a **new** frame |
| `workerCapable` | Hint for future Worker offload |

## Registry

`createRegistry()` supports:

- `register(method)` — rejects invalid or duplicate definitions
- `get(id)` / `has(id)` / `list()`
- `getParameters(id)`
- `validateParams(id, params)`
- `isCompatible(id, imageInfo)`

Built-ins are registered by `registerBuiltinMethods`:

- `brightness`, `contrast`, `saturation`, `sharp` — atomic ops
- `basic-adjust`, `balanced` — composite wrappers around existing Stage 1 behaviour
- `auto` — metadata/planner entry (resolved before pipeline execution)

## Pipeline

`runPipeline(originalFrame, steps, { registry })`:

1. Clones the original frame (does not mutate it)
2. For each `{ methodId, params }`: validate → compatibility → `process`
3. Feeds each output into the next step
4. Returns a `ProcessingResult`

Future algorithms (denoising, deblurring, AI restoration, …) plug in by **registering a new method** with the same interface — no pipeline rewrite.

## ProcessingResult

```js
{
  ok: boolean,
  image: ImageFrame | null,
  steps: [{ index, methodId, ok, params, error }],
  errors: [{ message, code, methodId, stepIndex }],
  meta: { original, stepCount, methodIds, ... }
}
```

## UI compatibility

The current interface still uses Stage 1 presets (shared sliders).  
`planUiEnhancementSteps` + `runUiEnhancement` map those presets onto a `basic-adjust` pipeline step so visual behaviour stays the same while the engine becomes extensible.

## Web Workers

**Not introduced in Stage 2.**  
CSS-filter methods need Canvas/OffscreenCanvas; only buffer sharpening is marked `workerCapable: true`. A Worker would add complexity without helping the current composite UI path. Recommended later: OffscreenCanvas + transferable `ImageData` for `workerCapable` methods.

See `getWorkerCompatibilityReport()`.

## Local development server

`npm start` → `node scripts/dev-server.mjs`

- Port `4173` (override with `PORT`)
- Serves the **project root**
- Safe path resolution (blocks `..` traversal)
- Correct MIME types for HTML/CSS/JS/images

## Honest capability boundary

Analysis remains simple pixel statistics.  
Sharpening remains a local contrast boost and does not restore lost detail.  
No PSNR/SSIM or AI models in this stage.

## Research (Stage 3.1 / 3.2B)

Library and algorithm selection for professional classical enhancement is documented in:

[`docs/research/IMAGE_PROCESSING_RESEARCH.md`](./research/IMAGE_PROCESSING_RESEARCH.md)

Local OpenCV.js provenance, hashes, init contract, and runtime verification:

[`docs/research/OPENCV_BUILD.md`](./research/OPENCV_BUILD.md)

Canonical offline assets live in `vendor/opencv/` (`opencv.js` + `opencv_js.wasm`).  
Loader helper: `core/opencv/opencv-loader.js`. CLAHE is **not** wired into the UI yet.
