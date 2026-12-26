# Stage 2 architecture audit

Inspected: `core/image-io.js`, `core/analysis.js`, `core/enhance.js`, `core/export.js`, `frontend/js/app.js`, `tests/*`, `package.json`, `docs/architecture.md`.

## Image data flow

1. File → `validateImageFile` → object URL → `HTMLImageElement` stored as `state.original`.
2. Analysis draws a downscaled copy to a temporary canvas and computes metrics.
3. Enhancement draws the original into a **new** canvas (`enhanceImage`) and stores it as `state.processed`.
4. Export clones the processed canvas into a downloadable blob.

Original and processed images are kept separately. The original image element is not mutated by enhancement.

## Method selection and execution

UI method IDs (`auto`, `brightness`, `contrast`, `saturation`, `sharp`, `balanced`) feed `resolveEnhancementParams`, which fills slider defaults. A single `enhanceImage` call then applies brightness/contrast/saturation (Canvas CSS filters) plus optional sharpening.

Methods are therefore **parameter presets for one combined operation**, not independently chained pipeline steps.

## Combining operations

Stage 1 cannot run true sequential multi-method pipelines. Color adjustment and sharpening happen inside one function.

## Coupling

- `enhanceImage` depends on browser Canvas/`ctx.filter`.
- Method IDs and defaults are hardcoded in `resolveEnhancementParams` / `METHOD_NAMES`.
- UI knows method IDs and slider names directly.

## Reusable without modification

- `validateImageFile`, URL tracker, export helpers
- `computeMetrics`, `recommendMethod`, `analyzeImage`
- `applySharpenToBuffers`, `resolveEnhancementParams`, `enhanceImage` (kept as compatibility layer)

## Stage 2 direction

Introduce registry + pipeline + standardized results around the existing operations. Preserve UI behavior by mapping the current preset model onto one registered composite step (with optional future multi-step expansion). Defer Web Workers until OffscreenCanvas/buffer transfer is justified.
