# APPENDIX A. PROGRAM SOURCE CODE AND PROJECT STRUCTURE

This appendix documents the current LumaTrace implementation. It describes the production browser application and separates that application from development tools and research infrastructure. Source listings reproduce the current files. Where a file is too large for a complete listing, the appendix gives clearly marked excerpts with original line numbers. No listing is pseudocode.

LumaTrace is a client-side image analysis and enhancement system. Upload, analysis, processing, comparison, and export run in the browser. The local Node server serves static files only. The application has no backend and no remote inference API.

## A.1. General project structure

The production application consists of the user interface in `frontend/`, the processing modules in `core/`, and the local third-party runtimes and model files in `vendor/`. Development and verification use `scripts/`, `tests/`, and `package.json`. Coursework experiments and model-selection studies live under `research/` and `docs/research/`. Those research assets are not production application modules.

`README.md` and `docs/architecture.md` still describe an earlier Stage 2 state in which neural models, Web Workers, and CLAHE were outside the running system. The current implementation includes OpenCV methods, Real-ESRGAN ×4, NAFNet motion deblurring, dedicated Workers, and reference-free quality diagnostics. This appendix follows the running code. `docs/LUMATRACE_SYSTEM_OVERVIEW.md` is a later implementation overview and is consistent with the current production path.

### Compact project tree

```text
LumaTrace_photo/
├── index.html                          # root redirect to frontend/
├── package.json                        # start, test, and research scripts
├── README.md                           # project notes; partly outdated
├── frontend/                           # production UI
│   ├── index.html
│   ├── css/app.css
│   └── js/app.js
├── core/                               # production processing modules
│   ├── image-io.js
│   ├── image-frame.js
│   ├── analysis.js
│   ├── enhance.js
│   ├── export.js
│   ├── result.js
│   ├── registry.js
│   ├── pipeline.js
│   ├── engine.js
│   ├── opencv/opencv-loader.js
│   ├── adapters/
│   │   ├── opencv-adapter.js
│   │   ├── onnx-runtime-adapter.js
│   │   ├── super-resolution-adapter.js
│   │   ├── super-resolution-tiling.js
│   │   └── nafnet-deblur-adapter.js
│   ├── methods/
│   │   ├── builtin.js
│   │   ├── clahe.js
│   │   ├── opencv-filter-utils.js
│   │   ├── median-blur.js
│   │   ├── gaussian-blur.js
│   │   ├── bilateral-filter.js
│   │   ├── denoising.js
│   │   ├── unsharp-mask.js
│   │   ├── deblurring.js
│   │   ├── super-resolution.js
│   │   └── nafnet-deblur.js
│   ├── workers/
│   │   ├── super-resolution-client.js
│   │   ├── super-resolution-worker-core.js
│   │   ├── super-resolution.worker.js
│   │   ├── nafnet-deblur-client.js
│   │   ├── nafnet-worker-core.js
│   │   └── nafnet-deblur.worker.js
│   └── quality/
│       ├── metric-utils.js
│       ├── quality-metrics.js
│       ├── enhancement-analysis.js
│       └── nafnet-quality-gates.js
├── vendor/                             # local runtimes and model assets
│   ├── opencv/                         # OpenCV.js 5.0.0 loader and WASM
│   ├── onnxruntime/                    # ONNX Runtime Web 1.31.1
│   └── models/
│       ├── realesr-general-x4v3/       # production AI Upscale weights
│       ├── nafnet-gopro-w32/           # production AI Deblurring weights
│       ├── restormer-dpdd-single/      # research model, not registered in the UI
│       └── fsnet/                      # research model, not registered in the UI
├── scripts/                            # development, verification, and research scripts
│   ├── dev-server.mjs                  # local static server
│   ├── verify-*.mjs / run-opencv-*.mjs # OpenCV and super-resolution checks
│   ├── nafnet/                         # NAFNet verification and research scripts
│   ├── restormer/                      # Restormer research scripts
│   ├── fsnet/                          # FSNet research scripts
│   └── convir/                         # ConvIR research scripts
├── tests/                              # Node and browser verification
├── docs/
│   ├── LUMATRACE_SYSTEM_OVERVIEW.md    # current implementation overview
│   ├── architecture.md                 # Stage 2 notes; partly outdated
│   ├── quality-metrics.md
│   └── research/                       # model-selection and verification reports
└── research/                           # Chapter 4 toolkit and E1–E7 experiments
    ├── lumatrace_research_tools.py
    └── experiments/
        ├── run-e1.mjs … run-e7.mjs
        └── E1/ … E7/
```

Generated files, dependency directories, caches, model binaries, and experiment outputs are omitted from this tree.

### Component roles

| Path | Role | Class |
| --- | --- | --- |
| `index.html` | Redirects the site root to `frontend/`. | Production entry |
| `frontend/index.html` | Ukrainian workspace: Upload, Methods, Compare, Export. Loads core scripts in dependency order. | Production UI |
| `frontend/js/app.js` | Session state, upload, analysis display, method dispatch, Compare, and download. | Production UI |
| `frontend/css/app.css` | Presentation styles. | Production UI |
| `core/image-io.js` | PNG/JPEG/WEBP validation and object-URL tracking. | Production |
| `core/image-frame.js` | Canvas or RGBA buffer frames used by the engine. | Production |
| `core/analysis.js` | Downscaled brightness, contrast, and saturation statistics; Auto recommendation. The analysis reads pixels and does not replace the image. | Production |
| `core/quality/*` | Reference-free diagnostics, textual comparison, and NAFNet numerical gates. | Production |
| `core/engine.js`, `registry.js`, `pipeline.js`, `result.js` | Method registry, sequential pipeline, and standardized results. | Production |
| `core/enhance.js`, `core/methods/builtin.js` | Classical Canvas brightness, contrast, saturation, and Laplacian-style sharpening. | Production |
| `core/opencv/`, `core/adapters/opencv-adapter.js`, OpenCV methods | Local OpenCV.js loading, Mat conversion, CLAHE, denoising, Unsharp Mask. | Production |
| `core/adapters/onnx-runtime-adapter.js`, super-resolution modules, SR Worker | Real-ESRGAN ×4 inference. | Production AI |
| `core/adapters/nafnet-deblur-adapter.js`, NAFNet method, NAFNet Worker | NAFNet-GoPro-width32 motion deblurring. | Production AI |
| `core/export.js` | PNG, JPEG, and WEBP export of the processed canvas. | Production |
| `scripts/dev-server.mjs` | Serves the project root on port 4173. | Development |
| `tests/`, verification scripts under `scripts/` | Automated checks of the production modules. | Development / verification |
| `research/`, `docs/research/`, E1–E7 runners, Restormer/FSNet/ConvIR scripts | Experiment toolkit and research studies. | Research infrastructure |
| `vendor/models/restormer-dpdd-single/`, `vendor/models/fsnet/` | Research weights. These models are not registered in the production engine or UI. | Research assets |

### Processing flow

1. The user loads a PNG, JPEG, or WEBP file. `validateImageFile` accepts the file; the browser decodes it.
2. `analyzeImage` computes simple statistics and recommends a basic method. This step measures the image and leaves the source pixels unchanged.
3. The user selects a method. Auto resolves to a basic method only. Auto never selects CLAHE, denoising, Unsharp Mask, AI Upscale, or AI Deblurring.
4. Classical UI presets run as one `basic-adjust` step. CLAHE, the three denoisers, Unsharp Mask, AI Upscale ×4, and AI Deblurring each run as their own registered method.
5. OpenCV methods load OpenCV.js on demand and run on the main thread. AI methods run only in dedicated Workers.
6. After a successful apply, the Compare page can compute reference-free diagnostics. Export writes the processed canvas.

### Technical distinctions required by the implementation

- Classical enhancement changes pixels with Canvas filters, a Laplacian-style kernel, or OpenCV operators. AI processing runs neural models through ONNX Runtime Web.
- Image analysis (`analysis.js` and the quality diagnostics) measures an image. The processed result is produced only by an enhancement method.
- The UI method **Різкість** (`sharp` / `basic-adjust`) is a 4-neighbour Laplacian-style local contrast boost. The registry has no separate Laplacian sharpening method, and this control is not a deblurring method.
- Unsharp Mask increases apparent sharpness with a Gaussian detail mask. The source comment states that it is sharpening, not genuine deconvolution.
- AI Upscale ×4 uses Real-ESRGAN `general-x4v3` and produces an image whose width and height are exactly four times the input. The production application does not implement bicubic upscaling. Bicubic ×4 exists only as a research baseline in the Chapter 4 toolkit.
- NAFNet-GoPro-width32 is registered as AI Deblurring for motion blur. The UI states that the model is intended for motion blur and is not intended for defocus. A successful run is not evidence of general-purpose defocus restoration.
- Non-Local Means, Wiener filtering, and a dedicated Laplacian sharpening method are not implemented. `probeNlMeansSupport` and `probeWienerSupport` only inspect OpenCV APIs.

## A.2. Frontend and application entry point

The root `index.html` redirects to `frontend/`. The workspace loads core modules as classic scripts and then `frontend/js/app.js`. The development server is not part of the image-processing algorithms; it only serves files.


### Listing A.1 — Root entry redirect

Source file: `index.html`

Purpose: This file is the site-root entry point. It redirects the browser to the production interface in frontend/.

This listing is the complete current file.

```html
<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="refresh" content="0; url=frontend/">
  <title>LumaTrace</title>
  <link rel="canonical" href="frontend/">
</head>
<body>
  <p>Перехід до <a href="frontend/">LumaTrace</a>…</p>
</body>
</html>
```

### Listing A.2 — Production workspace and script loading order

Source file: `frontend/index.html`

Purpose: This file defines the four workspace pages and the method cards that the current UI actually exposes. The script block at the end loads core modules before app.js. Method cards include basic adjustments, CLAHE, three OpenCV denoisers, Unsharp Mask, AI Upscale ×4, and NAFNet AI Deblurring. The ONNX adapters and quality-gate module are loaded later by the dedicated Workers, not by this script list.

This listing is the complete current file.

```html
<!DOCTYPE html>
<html lang="uk">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>LumaTrace — покращення зображень</title>
<link rel="stylesheet" href="css/app.css">
</head>
<body>
<div class="app">
<aside class="sidebar">
 <div class="brand"><div class="brand-mark">✦</div><div><div class="brand-name">LumaTrace</div><div class="brand-sub">Image quality lab</div></div></div>
 <div><div class="nav-label">WORKSPACE</div>
 <nav>
  <button class="nav-btn active" data-page="upload"><span class="ico">↥</span><span class="nav-text">Завантаження</span></button>
  <button class="nav-btn" data-page="methods"><span class="ico">✧</span><span class="nav-text">Методи</span></button>
  <button class="nav-btn" data-page="compare"><span class="ico">◫</span><span class="nav-text">Порівняння</span></button>
  <button class="nav-btn" data-page="export"><span class="ico">⇩</span><span class="nav-text">Експорт</span></button>
 </nav></div>
 <div class="sidebar-bottom"><strong>Image enhancement</strong><p>Дослідження та покращення зображень для задач комп’ютерного зору.</p></div>
</aside>
<main class="main">
 <div class="topbar"><div class="breadcrumb">Workspace <span style="color:#c2bdb3">/</span> <span id="crumb">Завантаження</span></div><div class="status" id="app-status"><span class="dot" id="status-dot"></span><span id="status-text">Локальна обробка</span></div></div>

 <section class="page active" id="page-upload">
  <div class="page-head"><div><div class="eyebrow">01 / SOURCE IMAGE</div><h1>Почнемо з вашого зображення</h1><p class="lead">Завантажте фото, щоб оцінити його характеристики та отримати рекомендацію щодо покращення.</p></div></div>
  <div class="grid-main">
   <div class="card">
    <div class="card-title"><h2>Вхідне зображення</h2><span class="tag" id="file-tag">Файл не вибрано</span></div>
    <div class="upload-zone" id="dropzone">
     <div class="upload-content" id="upload-content"><div class="upload-icon">⇧</div><h3>Перетягніть фото сюди</h3><p>або виберіть файл зі свого пристрою<br>JPG, PNG, WEBP · обробка у браузері</p><button class="btn btn-primary" id="choose-btn">Обрати зображення</button></div>
     <img id="source-preview" class="preview-img hidden" alt="Попередній перегляд оригіналу">
    </div>
    <input type="file" id="file-input" accept="image/png,image/jpeg,image/webp" hidden>
    <div class="actions"><button class="btn btn-outline" id="clear-btn">Очистити</button><button class="btn btn-soft" id="analyze-btn">Проаналізувати фото ↗</button></div>
   </div>
   <div class="card">
    <div class="card-title"><h2>Аналіз зображення</h2><span class="tag">Автоматично</span></div>
    <div class="recommendation"><div class="rec-label">Рекомендований метод</div><h3 id="rec-title">Очікуємо зображення</h3><p id="rec-text">Після завантаження проаналізуємо яскравість, контраст і насиченість.</p></div>
    <div class="metrics"><div class="metric"><small>Яскравість</small><strong id="m-bright">—</strong></div><div class="metric"><small>Контраст</small><strong id="m-contrast">—</strong></div><div class="metric"><small>Насиченість</small><strong id="m-sat">—</strong></div></div>
    <div class="note">Попередня рекомендація базується на простих статистичних ознаках. Для наукового застосування алгоритм аналізу можна розширити.</div>
    <div class="actions"><button class="btn btn-primary" id="auto-btn">Застосувати авто режим</button></div>
   </div>
  </div>
  <div class="card" style="margin-top:20px"><div class="card-title"><h2>Пайплайн обробки</h2><span class="tag">Проєктна схема</span></div>
   <div class="pipeline">
    <div class="pipe-step"><div class="pipe-num">1</div><b>Завантаження</b><small>Вхідне фото</small></div>
    <div class="pipe-step"><div class="pipe-num">2</div><b>Аналіз</b><small>Статистика зображення</small></div>
    <div class="pipe-step"><div class="pipe-num">3</div><b>Вибір методу</b><small>Рекомендація / вручну</small></div>
    <div class="pipe-step"><div class="pipe-num">4</div><b>Покращення</b><small>Обробка пікселів</small></div>
    <div class="pipe-step"><div class="pipe-num">5</div><b>Оцінка й експорт</b><small>Порівняння та збереження</small></div>
   </div>
  </div>
 </section>

 <section class="page" id="page-methods">
  <div class="page-head"><div><div class="eyebrow">02 / ENHANCEMENT</div><h1>Оберіть метод покращення</h1><p class="lead">Можна застосувати рекомендований метод або налаштувати параметри вручну.</p></div><button class="btn btn-primary" id="apply-method">Застосувати метод</button></div>
  <div class="card"><div class="card-title"><h2>Базові методи</h2><span class="tag">Prototype</span></div>
   <div class="method-list">
    <button class="method selected" data-method="auto"><span class="method-icon">✦</span><span><strong>Авто покращення</strong><small>Автоматичний вибір за результатами аналізу</small></span></button>
    <button class="method" data-method="brightness"><span class="method-icon">☼</span><span><strong>Корекція яскравості</strong><small>Для темних або пересвічених фото</small></span></button>
    <button class="method" data-method="contrast"><span class="method-icon">◐</span><span><strong>Підсилення контрасту</strong><small>Розширення тонального діапазону</small></span></button>
    <button class="method" data-method="saturation"><span class="method-icon">◉</span><span><strong>Насиченість кольорів</strong><small>Корекція кольорової виразності</small></span></button>
    <button class="method" data-method="sharp"><span class="method-icon">⌁</span><span><strong>Різкість</strong><small>Підкреслення локальних деталей</small></span></button>
    <button class="method" data-method="balanced"><span class="method-icon">▧</span><span><strong>Збалансований режим</strong><small>М’яка корекція кількох параметрів</small></span></button>
    <button class="method" data-method="clahe"><span class="method-icon">▣</span><span><strong>CLAHE — Local Contrast Enhancement</strong><small>Enhances local contrast while limiting excessive contrast amplification. Useful for weak local contrast or uneven illumination.</small></span></button>
   </div>
   <div class="controls" id="basic-controls">
    <div class="control-row"><label for="brightness">Яскравість</label><input id="brightness" type="range" min="-60" max="60" value="0"><span class="control-value" id="brightness-val">0</span></div>
    <div class="control-row"><label for="contrast">Контраст</label><input id="contrast" type="range" min="-50" max="80" value="0"><span class="control-value" id="contrast-val">0</span></div>
    <div class="control-row"><label for="saturation">Насиченість</label><input id="saturation" type="range" min="-80" max="100" value="0"><span class="control-value" id="saturation-val">0</span></div>
    <div class="control-row"><label for="sharpness">Різкість</label><input id="sharpness" type="range" min="0" max="100" value="0"><span class="control-value" id="sharpness-val">0</span></div>
   </div>
   <div class="controls hidden" id="clahe-controls">
    <p class="note" style="margin-top:0">CLAHE applies contrast-limited adaptive histogram equalization on the luminance channel. It is not a universal restoration tool and does not remove noise, restore lost detail, or fix blur.</p>
    <div class="control-row control-row-wide"><label for="clip-limit">Clip Limit</label><input id="clip-limit" type="range" min="1" max="40" step="0.5" value="2"><span class="control-value" id="clip-limit-val">2</span></div>
    <p class="control-hint">Controls contrast limiting — higher values allow stronger local contrast.</p>
    <div class="control-row control-row-wide"><label for="tile-grid-size">Tile Grid Size</label><input id="tile-grid-size" type="range" min="2" max="16" step="1" value="8"><span class="control-value" id="tile-grid-size-val">8</span></div>
    <p class="control-hint">Local tile grid size (N×N) used for adaptive equalization.</p>
   </div>
  </div>

  <div class="card" style="margin-top:20px">
   <div class="card-title"><h2>Denoising — Noise Reduction</h2><span class="tag">OpenCV</span></div>
   <div class="method-list">
    <button class="method" data-method="median-blur"><span class="method-icon">◫</span><span><strong>Median Filter</strong><small>Impulse / salt-and-pepper noise reduction with an odd median window.</small></span></button>
    <button class="method" data-method="gaussian-blur"><span class="method-icon">◌</span><span><strong>Gaussian Blur</strong><small>Smoothing-based noise reduction. Softens grainy noise and fine detail.</small></span></button>
    <button class="method" data-method="bilateral-filter"><span class="method-icon">◎</span><span><strong>Bilateral Filter</strong><small>Edge-aware denoising — reduces noise while preserving edges better than Gaussian smoothing.</small></span></button>
   </div>
   <div class="controls hidden" id="median-controls">
    <p class="note" style="margin-top:0">Best for salt-and-pepper impulse noise. Kernel must be an odd size (3, 5, or 7).</p>
    <div class="control-row control-row-wide"><label for="median-kernel">Kernel size</label><input id="median-kernel" type="range" min="3" max="7" step="2" value="3"><span class="control-value" id="median-kernel-val">3</span></div>
   </div>
   <div class="controls hidden" id="gaussian-controls">
    <p class="note" style="margin-top:0">Smoothing-based denoising. Does not preserve all fine detail.</p>
    <div class="control-row control-row-wide"><label for="gaussian-kernel">Kernel size</label><input id="gaussian-kernel" type="range" min="3" max="7" step="2" value="3"><span class="control-value" id="gaussian-kernel-val">3</span></div>
    <div class="control-row control-row-wide"><label for="gaussian-sigma">Sigma</label><input id="gaussian-sigma" type="range" min="0" max="5" step="0.1" value="0.8"><span class="control-value" id="gaussian-sigma-val">0.8</span></div>
    <p class="control-hint">Sigma controls blur strength. 0 lets OpenCV derive sigma from the kernel size.</p>
   </div>
   <div class="controls hidden" id="bilateral-controls">
    <p class="note" style="margin-top:0">Edge-preserving denoising for Gaussian-like noise on images with clear edges.</p>
    <div class="control-row control-row-wide"><label for="bilateral-diameter">Diameter (d)</label><input id="bilateral-diameter" type="range" min="1" max="15" step="1" value="5"><span class="control-value" id="bilateral-diameter-val">5</span></div>
    <div class="control-row control-row-wide"><label for="bilateral-sigma-color">Color sigma</label><input id="bilateral-sigma-color" type="range" min="1" max="150" step="1" value="50"><span class="control-value" id="bilateral-sigma-color-val">50</span></div>
    <div class="control-row control-row-wide"><label for="bilateral-sigma-space">Space sigma</label><input id="bilateral-sigma-space" type="range" min="1" max="150" step="1" value="50"><span class="control-value" id="bilateral-sigma-space-val">50</span></div>
   </div>
  </div>

  <div class="card" style="margin-top:20px">
   <div class="card-title"><h2>Deblurring — Sharpness Restoration</h2><span class="tag">OpenCV</span></div>
   <div class="method-list">
    <button class="method" data-method="unsharp-mask"><span class="method-icon">⌁</span><span><strong>Unsharp Mask</strong><small>Classical sharpening via a Gaussian detail mask. Improves apparent sharpness — not genuine blur deconvolution.</small></span></button>
   </div>
   <div class="controls hidden" id="unsharp-controls">
    <p class="note" style="margin-top:0">Unsharp Mask is a sharpening technique. It enhances edges by amplifying the difference from a blurred copy. It does not reverse optical or motion blur like a true deconvolution method.</p>
    <div class="control-row control-row-wide"><label for="unsharp-radius">Radius</label><input id="unsharp-radius" type="range" min="3" max="9" step="2" value="5"><span class="control-value" id="unsharp-radius-val">5</span></div>
    <p class="control-hint">Gaussian kernel size used to form the detail mask.</p>
    <div class="control-row control-row-wide"><label for="unsharp-amount">Amount</label><input id="unsharp-amount" type="range" min="0.1" max="3" step="0.1" value="1"><span class="control-value" id="unsharp-amount-val">1</span></div>
    <p class="control-hint">Sharpening strength. Higher values increase edge contrast and may introduce halos.</p>
    <div class="control-row control-row-wide"><label for="unsharp-threshold">Threshold</label><input id="unsharp-threshold" type="range" min="0" max="32" step="1" value="2"><span class="control-value" id="unsharp-threshold-val">2</span></div>
    <p class="control-hint">Ignores weak differences to limit noise amplification.</p>
   </div>
  </div>

  <div class="card" style="margin-top:20px">
   <div class="card-title"><h2>Super Resolution — AI Enhancement</h2><span class="tag">Real-ESRGAN</span></div>
   <div class="method-list">
    <button class="method" data-method="ai-upscale-x4" type="button"><span class="method-icon">▣</span><span><strong>AI Upscale ×4</strong><small>Збільшення роздільної здатності зображення у 4 рази за допомогою нейронної мережі Real-ESRGAN. Реконструкція правдоподібних деталей та покращення візуальної якості.</small></span></button>
   </div>
   <div class="controls hidden" id="ai-upscale-controls">
    <p class="note" style="margin-top:0">Єдиний режим — ×4. Обробка виконується у фоновому Worker і завжди починається з оригінального зображення. Ліміт: до 1 Мп і не більше 2048 px на сторону.</p>
    <div class="ai-info" id="ai-upscale-size">Завантажте зображення, щоб побачити очікуваний розмір результату.</div>
    <div class="ai-warning hidden" id="ai-upscale-warning" role="status"></div>
    <div class="ai-progress hidden" id="ai-upscale-progress" aria-live="polite">
     <div class="ai-progress-text" id="ai-upscale-progress-text">AI Upscale…</div>
     <div class="ai-progress-track" aria-hidden="true"><div class="ai-progress-fill" id="ai-upscale-progress-fill"></div></div>
    </div>
    <div class="actions">
     <button class="btn btn-outline" id="cancel-ai-upscale" type="button" disabled>Скасувати</button>
    </div>
   </div>
  </div>

  <div class="card" style="margin-top:20px">
   <div class="card-title"><h2>AI Restoration — Motion Deblurring</h2><span class="tag">NAFNet</span></div>
   <div class="method-list">
    <button class="method" data-method="ai-deblur-nafnet-gopro-w32" type="button"><span class="method-icon">◎</span><span><strong>AI Deblurring</strong><small>Відновлення різкості фотографій із руховим розмиттям за допомогою нейронної мережі NAFNet.</small><small class="method-model">NAFNet-GoPro-width32</small></span></button>
   </div>
   <div class="controls hidden" id="ai-deblur-controls">
    <p class="note" style="margin-top:0">Модель NAFNet-GoPro-width32. Призначена для <strong>рухового розмиття</strong> (motion blur), не для розфокусу. Обробка лише у фоновому Worker з оригінального зображення. Без тайлінгу й автомасштабування. Максимальний розмір входу: <strong>1024 × 1024 px</strong>. Зображення понад 384 × 384 можуть оброблятися десятки секунд або довше.</p>
    <div class="ai-info" id="ai-deblur-size">Завантажте зображення, щоб перевірити сумісність розміру.</div>
    <div class="ai-warning hidden" id="ai-deblur-warning" role="status"></div>
    <div class="ai-progress hidden" id="ai-deblur-progress" aria-live="polite">
     <div class="ai-progress-text" id="ai-deblur-progress-text">AI Deblurring…</div>
     <div class="ai-progress-track" aria-hidden="true"><div class="ai-progress-fill" id="ai-deblur-progress-fill"></div></div>
    </div>
    <div class="actions">
     <button class="btn btn-outline" id="cancel-ai-deblur" type="button" disabled>Скасувати</button>
    </div>
   </div>
  </div>
 </section>

 <section class="page" id="page-compare">
  <div class="page-head"><div><div class="eyebrow">03 / VISUAL REVIEW</div><h1>Порівняйте результат</h1><p class="lead">Перемикайтеся між переглядом поруч і режимом розділеного зображення.</p></div></div>
  <div class="card">
   <div class="card-title"><h2>До / Після</h2><div style="display:flex;gap:7px"><button class="btn btn-soft" id="split-mode">Розділення</button><button class="btn btn-outline" id="side-mode">Поруч</button></div></div>
   <div id="split-view" class="compare-stage"><img id="split-original" alt="Оригінал"><div class="compare-overlay" id="compare-overlay"><img id="split-enhanced" alt="Покращене зображення"></div><div class="compare-line" id="compare-line"></div><div class="compare-knob" id="compare-knob">↔</div><input class="compare-range" id="compare-range" type="range" min="0" max="100" value="50" aria-label="Позиція розділення"></div>
   <div class="compare-labels"><span>Оригінал</span><span>Покращене</span></div>
   <div id="side-view" class="side-view hidden"><div><div class="tag" style="margin-bottom:8px">Оригінал</div><img id="side-original" alt="Оригінал поруч"></div><div><div class="tag" style="margin-bottom:8px">Покращене</div><img id="side-enhanced" alt="Покращене поруч"></div></div>
   <p class="note">Нижче — локальні діагностичні показники без еталонного зображення. Вони не є універсальною оцінкою якості.</p>
  </div>

  <div class="card quality-metrics-card" id="quality-metrics-card">
   <div class="card-title"><h2>Показники якості</h2><span class="tag">Без еталона</span></div>
   <p class="note" id="quality-metrics-lead" style="margin-top:0">Порівняння оригіналу та покращеного зображення. Зростання числа не означає автоматичного покращення.</p>
   <div class="qm-status" id="quality-metrics-status" role="status">Застосуйте метод, щоб порівняти показники оригіналу та результату.</div>
   <div class="ai-warning hidden" id="quality-metrics-banner" role="status"></div>
   <div class="qm-table-wrap">
    <table class="qm-table" id="quality-metrics-table">
     <thead>
      <tr>
       <th scope="col">Показник</th>
       <th scope="col">Оригінал</th>
       <th scope="col">Покращене</th>
       <th scope="col">Зміна</th>
      </tr>
     </thead>
     <tbody id="quality-metrics-body">
      <tr data-metric="sharpness">
       <th scope="row"><span class="qm-name">Різкість</span><span class="qm-desc">Tenengrad · сильніші градієнти яскравості, не обов’язково краща якість</span></th>
       <td data-col="original">—</td><td data-col="enhanced">—</td><td data-col="change">—</td>
      </tr>
      <tr data-metric="noise">
       <th scope="row"><span class="qm-name">Рівень шуму</span><span class="qm-desc">Immerkaer · нижче може означати менше шуму; текстура також підвищує оцінку</span></th>
       <td data-col="original">—</td><td data-col="enhanced">—</td><td data-col="change">—</td>
      </tr>
      <tr data-metric="contrast">
       <th scope="row"><span class="qm-name">Контраст</span><span class="qm-desc">RMS яскравості · зростання не є автоматичним покращенням</span></th>
       <td data-col="original">—</td><td data-col="enhanced">—</td><td data-col="change">—</td>
      </tr>
      <tr data-metric="dynamic-range">
       <th scope="row"><span class="qm-name">Динамічний діапазон</span><span class="qm-desc">Стійкий інтервал p5–p95 яскравості</span></th>
       <td data-col="original">—</td><td data-col="enhanced">—</td><td data-col="change">—</td>
      </tr>
      <tr data-metric="clipping">
       <th scope="row"><span class="qm-name">Відсікання</span><span class="qm-desc">Частка майже чорних (Y≤5) і майже білих (Y≥250) пікселів</span></th>
       <td data-col="original">—</td><td data-col="enhanced">—</td><td data-col="change">—</td>
      </tr>
      <tr data-metric="resolution">
       <th scope="row"><span class="qm-name">Роздільність</span><span class="qm-desc">Ширина × висота та кількість пікселів</span></th>
       <td data-col="original">—</td><td data-col="enhanced">—</td><td data-col="change">—</td>
      </tr>
     </tbody>
    </table>
   </div>
   <div class="qm-analysis" id="enhancement-analysis">
    <h3>Автоматичний аналіз результату</h3>
    <p class="note" id="enhancement-analysis-empty">Автоматичний аналіз з’явиться після успішного застосування методу.</p>
    <ul class="qm-analysis-list" id="enhancement-analysis-list"></ul>
    <p class="qm-analysis-summary hidden" id="enhancement-analysis-summary"></p>
   </div>
   <p class="note" id="quality-metrics-footnote">Немає єдиної оцінки якості. Усі поля — окремі індикатори.</p>
  </div>
 </section>

 <section class="page" id="page-export">
  <div class="page-head"><div><div class="eyebrow">04 / OUTPUT</div><h1>Експорт результату</h1><p class="lead">Збережіть покращене зображення у потрібному форматі.</p></div></div>
  <div class="export-grid">
   <div class="card"><div class="card-title"><h2>Параметри файлу</h2><span class="tag">Output</span></div>
    <div class="field"><label for="export-name">Назва файлу</label><input id="export-name" value="lumatrace-result"></div>
    <div class="field"><label for="export-format">Формат</label><select id="export-format"><option value="image/png">PNG — без втрат</option><option value="image/jpeg">JPEG — компактний</option><option value="image/webp">WEBP — сучасний формат</option></select></div>
    <div class="field hidden" id="quality-field"><label for="quality">Якість JPEG / WEBP</label><input id="quality" type="range" min="50" max="100" value="92"><div class="note"><span id="quality-value">92</span>%</div></div>
    <button class="btn btn-primary" id="download-btn">⇩ Завантажити результат</button>
   </div>
   <div class="card"><div class="card-title"><h2>Поточний результат</h2><span class="tag" id="export-status">Не оброблено</span></div><div style="min-height:250px;display:grid;place-items:center;background:#f3f0ea;border-radius:16px;padding:14px"><img id="export-preview" class="preview-img hidden" alt="Результат для експорту"><span id="export-empty" class="note">Після обробки тут з’явиться прев’ю.</span></div><p class="note">Файл формується локально у вашому браузері. Зображення не надсилається на сервер.</p></div>
  </div>
 </section>
 <div class="footer-note">LumaTrace · Інтерфейс-прототип для навчального проєкту «Методи та засоби підвищення якості зображень»</div>
</main>
</div>
<div class="toast" id="toast"></div>
<script src="../core/image-io.js"></script>
<script src="../core/analysis.js"></script>
<script src="../core/enhance.js"></script>
<script src="../core/export.js"></script>
<script src="../core/image-frame.js"></script>
<script src="../core/quality/metric-utils.js"></script>
<script src="../core/quality/quality-metrics.js"></script>
<script src="../core/quality/enhancement-analysis.js"></script>
<script src="../core/result.js"></script>
<script src="../core/registry.js"></script>
<script src="../core/pipeline.js"></script>
<script src="../core/opencv/opencv-loader.js"></script>
<script src="../core/adapters/opencv-adapter.js"></script>
<script src="../core/methods/builtin.js"></script>
<script src="../core/methods/clahe.js"></script>
<script src="../core/methods/opencv-filter-utils.js"></script>
<script src="../core/methods/median-blur.js"></script>
<script src="../core/methods/gaussian-blur.js"></script>
<script src="../core/methods/bilateral-filter.js"></script>
<script src="../core/methods/denoising.js"></script>
<script src="../core/methods/unsharp-mask.js"></script>
<script src="../core/methods/deblurring.js"></script>
<script src="../core/workers/super-resolution-client.js"></script>
<script src="../core/methods/super-resolution.js"></script>
<script src="../core/workers/nafnet-deblur-client.js"></script>
<script src="../core/methods/nafnet-deblur.js"></script>
<script src="../core/engine.js"></script>
<script src="js/app.js"></script>
</body>
</html>
```

### Listing A.3 — UI session state, upload, analysis, apply, and export

Source file: `frontend/js/app.js`

Purpose: app.js wires the interface to the core modules. It keeps the original image separate from the processed canvas, discards stale asynchronous results, and calls the engine rather than implementing the enhancement algorithms itself. Classical and OpenCV methods use the synchronous UI entry point. AI Upscale and AI Deblurring use the asynchronous UI entry point and separate AbortController objects.

Excerpt, original lines 1–54. This is not the complete file.

```javascript
1|/**
2| * LumaTrace — UI wiring.
3| * Image analysis / enhancement engine / export live in ../core modules.
4| */
5|(function () {
6|  'use strict';
7|
8|  const LT = window.LumaTrace;
9|  if (!LT) {
10|    console.error('LumaTrace core modules failed to load.');
11|    return;
12|  }
13|
14|  const engine = LT.getDefaultEngine ? LT.getDefaultEngine() : null;
15|  if (!engine) {
16|    console.error('LumaTrace enhancement engine failed to initialize.');
17|    return;
18|  }
19|
20|  const $ = (id) => document.getElementById(id);
21|
22|  const AI_UPSCALE_ID = 'ai-upscale-x4';
23|  const AI_DEBLUR_ID = 'ai-deblur-nafnet-gopro-w32';
24|  const AI_SOFT_WARN_PIXELS = 256 * 1024; // 0.25 MP
25|  /** Benchmark-informed UI tiers (Stage 5.5E); not guaranteed runtimes. */
26|  const AI_DEBLUR_WARN_NORMAL_SIDE = 384;
27|  const AI_DEBLUR_WARN_SLOW_SIDE = 512;
28|  const AI_DEBLUR_WARN_VERY_SLOW_SIDE = 768;
29|
30|  const state = {
31|    original: null,
32|    processed: null,
33|    selectedMethod: 'auto',
34|    imageName: 'image',
35|    lastMetrics: null,
36|    processing: false,
37|    lastResult: null,
38|    statusMode: 'idle',
39|  };
40|
41|  const urlTracker = LT.createUrlTracker();
42|  let processedPreviewUrl = null;
43|  /** Bumped on clear/replace/new apply to discard stale async results. */
44|  let processGeneration = 0;
45|  /** AbortController for the in-flight AI Upscale request (engine AbortSignal). */
46|  let aiAbortController = null;
47|  /** Separate AbortController for AI Deblurring (never shared with Upscale). */
48|  let aiDeblurAbortController = null;
49|  /** Bumped to drop stale quality-metric jobs after clear / replace / new apply. */
50|  let qualityMetricsJob = 0;
51|  let qualityMetricsTimer = null;
52|  let qualityMetricsComparison = null;
53|  let qualityMetricsStatus = 'idle';
54|  let qualityAnalysis = null;
```

Excerpt, original lines 911–969. This is not the complete file.

```javascript
911|  function runAnalysis() {
912|    if (!state.original) {
913|      toast('Спочатку завантажте фото.');
914|      return null;
915|    }
916|
917|    const { metrics, recommendation } = LT.analyzeImage(state.original);
918|    state.lastMetrics = metrics;
919|    $('m-bright').textContent = metrics.brightness + '%';
920|    $('m-contrast').textContent = metrics.contrast + '%';
921|    $('m-sat').textContent = metrics.saturation + '%';
922|    $('rec-title').textContent = recommendation.title;
923|    $('rec-text').textContent = recommendation.description;
924|    $('rec-title').dataset.method = recommendation.method;
925|    return recommendation.method;
926|  }
927|
928|  function loadFile(file) {
929|    const validation = LT.validateImageFile(file);
930|    if (!validation.ok) {
931|      toast(validation.reason);
932|      return;
933|    }
934|
935|    invalidatePendingProcessing();
936|    state.processed = null;
937|    state.lastResult = null;
938|    resetQualityMetricsUi('Завантажено нове зображення. Застосуйте метод, щоб оновити показники.');
939|
940|    const url = urlTracker.create(file);
941|    const img = new Image();
942|    img.onload = () => {
943|      state.original = img;
944|      state.imageName = LT.stripExtension(file.name);
945|      state.processed = null;
946|      revokeProcessedPreview();
947|
948|      $('source-preview').src = url;
949|      $('source-preview').classList.remove('hidden');
950|      $('upload-content').classList.add('hidden');
951|      $('file-tag').textContent = file.name;
952|      $('export-name').value = state.imageName || LT.DEFAULT_EXPORT_NAME;
953|      $('export-status').textContent = 'Очікує обробки';
954|      $('export-preview').classList.add('hidden');
955|      $('export-empty').classList.remove('hidden');
956|
957|      runAnalysis();
958|      updateAiUpscalePanel();
959|      updateAiDeblurPanel();
960|      updateCompare();
961|      resetQualityMetricsUi('Завантажено нове зображення. Застосуйте метод, щоб оновити показники.');
962|      toast('Зображення завантажено');
963|    };
964|    img.onerror = () => {
965|      urlTracker.revoke();
966|      toast('Не вдалося відкрити зображення.');
967|    };
968|    img.src = url;
969|  }
```

Excerpt, original lines 1190–1235. This is not the complete file.

```javascript
1190|  async function applyAiUpscale(sourceRef, generation) {
1191|    const width = sourceRef.naturalWidth || sourceRef.width || 0;
1192|    const height = sourceRef.naturalHeight || sourceRef.height || 0;
1193|    const assess = assessAiUpscaleInput(width, height);
1194|    updateAiUpscalePanel();
1195|    if (!assess.ok) {
1196|      finishFailure(assess.message, generation, sourceRef);
1197|      return;
1198|    }
1199|
1200|    toast('Очікуваний результат: ' + assess.outW + ' × ' + assess.outH + ' px');
1201|    if (assess.warn) {
1202|      toast(
1203|        'Увага: ' +
1204|          assess.megapixels.toFixed(2) +
1205|          ' Мп — AI Upscale може зайняти багато часу.'
1206|      );
1207|    }
1208|
1209|    aiAbortController = new AbortController();
1210|    setProcessingUi(true, 'AI Upscale…');
1211|    showAiProgress({ stage: 'initialize' });
1212|    setAppStatus('processing', 'AI Upscale: ініціалізація моделі…');
1213|
1214|    let result;
1215|    try {
1216|      result = await engine.runUiEnhancementAsync({
1217|        source: sourceRef,
1218|        methodId: AI_UPSCALE_ID,
1219|        signal: aiAbortController.signal,
1220|        onProgress: (event) => {
1221|          if (generation !== processGeneration || state.original !== sourceRef) return;
1222|          showAiProgress(event);
1223|          setAppStatus('processing', formatAiProgress(event));
1224|        },
1225|      });
1226|    } finally {
1227|      aiAbortController = null;
1228|    }
1229|
1230|    if (generation !== processGeneration || state.original !== sourceRef) {
1231|      return;
1232|    }
1233|
1234|    if (!result || !result.ok || !result.canvas) {
1235|      const err = result && result.errors && result.errors[0];
```

Excerpt, original lines 1300–1338. This is not the complete file.

```javascript
1300|  async function applyAiDeblur(sourceRef, generation) {
1301|    const width = sourceRef.naturalWidth || sourceRef.width || 0;
1302|    const height = sourceRef.naturalHeight || sourceRef.height || 0;
1303|    const assess = assessAiDeblurInput(width, height);
1304|    updateAiDeblurPanel();
1305|    if (!assess.ok) {
1306|      finishFailure(assess.message, generation, sourceRef);
1307|      return;
1308|    }
1309|
1310|    toast(assess.message);
1311|    if (assess.warn && assess.warnMessage) {
1312|      toast(assess.warnMessage);
1313|    }
1314|
1315|    aiDeblurAbortController = new AbortController();
1316|    setProcessingUi(true, 'AI Deblurring…');
1317|    showAiDeblurProgress({ stage: 'initialize', percent: 0 });
1318|    setAppStatus('processing', 'AI Deblurring: ініціалізація моделі…');
1319|
1320|    let result;
1321|    try {
1322|      result = await engine.runUiEnhancementAsync({
1323|        source: sourceRef,
1324|        methodId: AI_DEBLUR_ID,
1325|        signal: aiDeblurAbortController.signal,
1326|        onProgress: (event) => {
1327|          if (generation !== processGeneration || state.original !== sourceRef) return;
1328|          showAiDeblurProgress(event);
1329|          setAppStatus('processing', formatAiDeblurProgress(event));
1330|        },
1331|      });
1332|    } finally {
1333|      aiDeblurAbortController = null;
1334|    }
1335|
1336|    if (generation !== processGeneration || state.original !== sourceRef) {
1337|      return;
1338|    }
```

Excerpt, original lines 1421–1586. This is not the complete file.

```javascript
1421|  async function applyFilter(method) {
1422|    if (!state.original) {
1423|      toast('Спочатку завантажте фото.');
1424|      return;
1425|    }
1426|    if (state.processing) {
1427|      toast('Зачекайте, триває обробка…');
1428|      return;
1429|    }
1430|
1431|    const sourceRef = state.original;
1432|    const generation = ++processGeneration;
1433|    let recommendedMethod = null;
1434|    let activeMethod = method;
1435|
1436|    if (activeMethod === 'auto') {
1437|      recommendedMethod = runAnalysis() || 'balanced';
1438|      activeMethod = recommendedMethod;
1439|    }
1440|
1441|    // Auto never selects AI Upscale or AI Deblurring; keep them manual-only.
1442|    if (activeMethod === AI_UPSCALE_ID) {
1443|      state.processing = true;
1444|      setProcessingUi(true, 'AI Upscale…');
1445|      try {
1446|        await applyAiUpscale(sourceRef, generation);
1447|      } catch (err) {
1448|        console.error(err);
1449|        finishFailure(
1450|          (err && err.message) || 'Помилка під час обробки зображення.',
1451|          generation,
1452|          sourceRef
1453|        );
1454|      } finally {
1455|        if (generation === processGeneration) {
1456|          state.processing = false;
1457|          hideAiProgress();
1458|          setProcessingUi(false);
1459|          if (state.statusMode === 'loading' || state.statusMode === 'processing') {
1460|            setAppStatus('idle', 'Локальна обробка');
1461|          }
1462|        }
1463|      }
1464|      return;
1465|    }
1466|
1467|    if (activeMethod === AI_DEBLUR_ID) {
1468|      state.processing = true;
1469|      setProcessingUi(true, 'AI Deblurring…');
1470|      try {
1471|        await applyAiDeblur(sourceRef, generation);
1472|      } catch (err) {
1473|        console.error(err);
1474|        finishFailure(
1475|          (err && err.message) || 'Помилка під час обробки зображення.',
1476|          generation,
1477|          sourceRef
1478|        );
1479|      } finally {
1480|        if (generation === processGeneration) {
1481|          state.processing = false;
1482|          hideAiDeblurProgress();
1483|          setProcessingUi(false);
1484|          if (state.statusMode === 'loading' || state.statusMode === 'processing') {
1485|            setAppStatus('idle', 'Локальна обробка');
1486|          }
1487|        }
1488|      }
1489|      return;
1490|    }
1491|
1492|    const needsOpenCv =
1493|      (LT.isOpenCvMethodId && LT.isOpenCvMethodId(activeMethod)) ||
1494|      activeMethod === 'clahe' ||
1495|      activeMethod === 'median-blur' ||
1496|      activeMethod === 'gaussian-blur' ||
1497|      activeMethod === 'bilateral-filter';
1498|    const sliders = readMethodParams(activeMethod);
1499|    const displayName =
1500|      (LT.METHOD_NAMES && LT.METHOD_NAMES[activeMethod]) || activeMethod;
1501|
1502|    state.processing = true;
1503|    setProcessingUi(true, needsOpenCv ? 'Підготовка…' : 'Обробка…');
1504|
1505|    try {
1506|      if (needsOpenCv) {
1507|        setAppStatus('loading', 'Завантаження OpenCV…');
1508|        toast('Ініціалізація OpenCV…');
1509|        try {
1510|          await LT.ensureOpenCv({ timeoutMs: 30000 });
1511|        } catch (err) {
1512|          finishFailure(
1513|            (err && err.message) || 'Не вдалося ініціалізувати OpenCV.',
1514|            generation,
1515|            sourceRef
1516|          );
1517|          return;
1518|        }
1519|        if (generation !== processGeneration || state.original !== sourceRef) {
1520|          return;
1521|        }
1522|        setProcessingUi(true, 'Обробка…');
1523|        setAppStatus('processing', 'Обробка: ' + displayName);
1524|        toast('Обробка: ' + displayName);
1525|      } else {
1526|        const planned = LT.planUiEnhancementSteps(activeMethod, sliders, {
1527|          brightness: state.lastMetrics ? state.lastMetrics.brightness : 50,
1528|        });
1529|        const plannedSharp =
1530|          planned[0] && planned[0].params ? planned[0].params.sharpness || 0 : 0;
1531|        const megapixels =
1532|          ((state.original.naturalWidth || 0) * (state.original.naturalHeight || 0)) /
1533|          1e6;
1534|        if (megapixels > 12 && plannedSharp > 0) {
1535|          toast('Велике зображення — різкість може зайняти кілька секунд…');
1536|        } else {
1537|          toast('Обробка…');
1538|        }
1539|        setAppStatus('processing', 'Обробка…');
1540|      }
1541|
1542|      // Yield so the loading/processing UI can paint before sync work.
1543|      await new Promise((resolve) => setTimeout(resolve, 30));
1544|      if (generation !== processGeneration || state.original !== sourceRef) {
1545|        return;
1546|      }
1547|
1548|      const result = engine.runUiEnhancement({
1549|        source: sourceRef,
1550|        methodId: method === 'auto' ? 'auto' : activeMethod,
1551|        recommendedMethod: recommendedMethod || activeMethod,
1552|        sliders: sliders,
1553|        metrics: state.lastMetrics,
1554|      });
1555|
1556|      if (generation !== processGeneration || state.original !== sourceRef) {
1557|        return;
1558|      }
1559|
1560|      state.lastResult = result;
1561|      if (!result.ok || !result.canvas) {
1562|        const message =
1563|          (result.errors && result.errors[0] && result.errors[0].message) ||
1564|          'Помилка під час обробки зображення.';
1565|        finishFailure(message, generation, sourceRef);
1566|        return;
1567|      }
1568|
1569|      finishSuccess(result, activeMethod, generation, sourceRef);
1570|    } catch (err) {
1571|      console.error(err);
1572|      finishFailure(
1573|        (err && err.message) || 'Помилка під час обробки зображення.',
1574|        generation,
1575|        sourceRef
1576|      );
1577|    } finally {
1578|      if (generation === processGeneration) {
1579|        state.processing = false;
1580|        setProcessingUi(false);
1581|        if (state.statusMode === 'loading' || state.statusMode === 'processing') {
1582|          setAppStatus('idle', 'Локальна обробка');
1583|        }
1584|      }
1585|    }
1586|  }
```

Excerpt, original lines 1709–1733. This is not the complete file.

```javascript
1709|  $('download-btn').onclick = async () => {
1710|    if (!state.processed) {
1711|      toast('Спочатку застосуйте метод покращення.');
1712|      return;
1713|    }
1714|    try {
1715|      const mime = $('export-format').value;
1716|      const quality = +$('quality').value / 100;
1717|      const { blob, filename } = await LT.exportProcessedImage(state.processed, {
1718|        mime,
1719|        quality,
1720|        filename: $('export-name').value,
1721|      });
1722|      const a = document.createElement('a');
1723|      const href = URL.createObjectURL(blob);
1724|      a.href = href;
1725|      a.download = filename;
1726|      a.click();
1727|      setTimeout(() => URL.revokeObjectURL(href), 1000);
1728|      toast('Експорт готовий');
1729|    } catch (err) {
1730|      console.error(err);
1731|      toast(err.message || 'Не вдалося сформувати файл.');
1732|    }
1733|  };
```

### Listing A.4 — Local development server

Source file: `scripts/dev-server.mjs`

Purpose: This development server uses Node built-in modules only. It serves the project root, blocks path traversal, and by default listens on port 4173. It does not process images.

This listing is the complete current file.

```javascript
/**
 * LumaTrace local development server (Node built-ins only).
 * Serves the project root on port 4173 with path traversal protection.
 */
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_PORT = 4173;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

function contentType(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

/**
 * Resolve a URL path to a file inside ROOT. Returns null if outside root.
 */
export function resolveSafePath(urlPath, rootDir = ROOT) {
  const decoded = decodeURIComponent((urlPath || '/').split('?')[0].split('#')[0]);
  const relative = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(rootDir, relative || 'index.html');
  const rootWithSep = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;
  if (candidate !== rootDir && !candidate.startsWith(rootWithSep)) {
    return null;
  }
  return candidate;
}

export function createDevServer(options = {}) {
  const rootDir = path.resolve(options.rootDir || ROOT);
  const server = http.createServer((req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      let filePath = resolveSafePath(req.url || '/', rootDir);
      if (!filePath) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
        const rootWithSep = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;
        if (!filePath.startsWith(rootWithSep) && filePath !== rootDir) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
      }

      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const type = contentType(filePath);
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      console.error('[LumaTrace] server error:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    }
  });

  return server;
}

function start() {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const server = createDevServer({ rootDir: ROOT });

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.error(
        `[LumaTrace] Port ${port} is already in use. Stop the other process or set PORT to another value.`
      );
    } else {
      console.error('[LumaTrace] Failed to start development server:', err.message || err);
    }
    process.exit(1);
  });

  server.listen(port, () => {
    console.log(`[LumaTrace] Dev server running at http://localhost:${port}/`);
    console.log(`[LumaTrace] Open http://localhost:${port}/frontend/`);
    console.log(`[LumaTrace] Serving root: ${ROOT}`);
  });
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  start();
}
```

## A.3. Image input and validation

Input handling accepts PNG, JPEG, and WEBP. Validation checks the MIME type, or the file extension when the type is empty or `application/octet-stream`. Decoding is performed by the browser. The engine then wraps pixels in an `ImageFrame`. Processors must return a new frame; the pipeline rejects reuse of the input object.


### Listing A.5 — Image file validation and object-URL tracking

Source file: `core/image-io.js`

Purpose: This module validates uploaded files and tracks object URLs so previous URLs can be revoked. It does not decode pixels and does not modify image content.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — image loading and validation helpers.
 * Works in browser (global LumaTrace) and Node (module.exports).
 */
(function (root, factory) {
  const api = factory();
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ALLOWED_MIME_TYPES = Object.freeze([
    'image/png',
    'image/jpeg',
    'image/webp',
  ]);

  const ALLOWED_EXTENSIONS = Object.freeze(['.png', '.jpg', '.jpeg', '.webp']);

  /**
   * @param {File|{name?:string,type?:string}} file
   * @returns {{ok:true}|{ok:false,reason:string}}
   */
  function validateImageFile(file) {
    if (!file) {
      return { ok: false, reason: 'Файл не вибрано.' };
    }

    const type = (file.type || '').toLowerCase();
    if (type && ALLOWED_MIME_TYPES.includes(type)) {
      return { ok: true };
    }

    const name = (file.name || '').toLowerCase();
    const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => name.endsWith(ext));
    if ((!type || type === 'application/octet-stream') && hasAllowedExt) {
      return { ok: true };
    }

    if (type && type.startsWith('image/')) {
      return {
        ok: false,
        reason: 'Підтримуються лише PNG, JPEG та WEBP.',
      };
    }

    return {
      ok: false,
      reason: 'Будь ласка, оберіть файл зображення (PNG, JPEG або WEBP).',
    };
  }

  function stripExtension(filename) {
    return String(filename || 'image').replace(/\.[^.]+$/, '') || 'image';
  }

  /**
   * Tracks object URLs so callers can revoke them safely.
   */
  function createUrlTracker() {
    let currentUrl = null;

    return {
      create(file) {
        if (typeof URL === 'undefined' || !URL.createObjectURL) {
          throw new Error('Object URL API is unavailable.');
        }
        if (currentUrl) {
          URL.revokeObjectURL(currentUrl);
          currentUrl = null;
        }
        currentUrl = URL.createObjectURL(file);
        return currentUrl;
      },
      revoke() {
        if (currentUrl && typeof URL !== 'undefined') {
          URL.revokeObjectURL(currentUrl);
          currentUrl = null;
        }
      },
      get current() {
        return currentUrl;
      },
    };
  }

  return {
    ALLOWED_MIME_TYPES,
    ALLOWED_EXTENSIONS,
    validateImageFile,
    stripExtension,
    createUrlTracker,
  };
});
```

### Listing A.6 — ImageFrame abstraction

Source file: `core/image-frame.js`

Purpose: The engine operates on ImageFrame objects backed by a canvas or an RGBA buffer. Helper functions clone frames, read pixels, and convert buffers to canvases. The original upload is not overwritten.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — lightweight image frame abstraction for the enhancement engine.
 * Frames are immutable from the caller's perspective: processors must return a new frame.
 */
(function (root, factory) {
  const api = factory();
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * @typedef {object} ImageFrame
   * @property {'canvas'|'buffer'} kind
   * @property {number} width
   * @property {number} height
   * @property {HTMLCanvasElement} [canvas]
   * @property {Uint8ClampedArray} [data]
   */

  function assertSize(width, height) {
    if (!width || !height || width < 1 || height < 1) {
      throw new Error('Image has invalid dimensions.');
    }
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @returns {ImageFrame}
   */
  function createFrameFromCanvas(canvas) {
    assertSize(canvas.width, canvas.height);
    return {
      kind: 'canvas',
      width: canvas.width,
      height: canvas.height,
      canvas: canvas,
    };
  }

  /**
   * @param {number} width
   * @param {number} height
   * @param {Uint8ClampedArray|Uint8Array} data
   * @returns {ImageFrame}
   */
  function createFrameFromBuffer(width, height, data) {
    assertSize(width, height);
    const expected = width * height * 4;
    if (!data || data.length !== expected) {
      throw new Error('Pixel buffer size does not match frame dimensions.');
    }
    return {
      kind: 'buffer',
      width: width,
      height: height,
      data: data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data),
    };
  }

  /**
   * Create a canvas-backed frame from an HTML image / canvas / video frame.
   * @param {CanvasImageSource} source
   * @returns {ImageFrame}
   */
  function createFrameFromSource(source) {
    if (typeof document === 'undefined') {
      throw new Error('createFrameFromSource requires a browser DOM.');
    }
    const width = source.naturalWidth || source.width;
    const height = source.naturalHeight || source.height;
    assertSize(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0);
    return createFrameFromCanvas(canvas);
  }

  /**
   * Deep-copy a frame so downstream steps cannot mutate the original.
   * @param {ImageFrame} frame
   * @returns {ImageFrame}
   */
  function cloneFrame(frame) {
    if (!frame) throw new Error('Cannot clone an empty frame.');
    if (frame.kind === 'buffer') {
      return createFrameFromBuffer(frame.width, frame.height, new Uint8ClampedArray(frame.data));
    }
    if (frame.kind === 'canvas') {
      if (typeof document === 'undefined') {
        throw new Error('Cloning a canvas frame requires a browser DOM.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = frame.width;
      canvas.height = frame.height;
      canvas.getContext('2d').drawImage(frame.canvas, 0, 0);
      return createFrameFromCanvas(canvas);
    }
    throw new Error('Unknown frame kind: ' + frame.kind);
  }

  /**
   * @param {ImageFrame} frame
   * @returns {{width:number,height:number,data:Uint8ClampedArray}}
   */
  function getFramePixels(frame) {
    if (frame.kind === 'buffer') {
      return { width: frame.width, height: frame.height, data: frame.data };
    }
    if (frame.kind === 'canvas') {
      const ctx = frame.canvas.getContext('2d', { willReadFrequently: true });
      const imageData = ctx.getImageData(0, 0, frame.width, frame.height);
      return { width: frame.width, height: frame.height, data: imageData.data };
    }
    throw new Error('Unknown frame kind: ' + frame.kind);
  }

  /**
   * Ensure a canvas-backed frame (converts buffer frames when a DOM is available).
   * @param {ImageFrame} frame
   * @returns {ImageFrame}
   */
  function ensureCanvasFrame(frame) {
    if (frame.kind === 'canvas') return frame;
    if (typeof document === 'undefined') {
      throw new Error('Canvas conversion requires a browser DOM.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = frame.width;
    canvas.height = frame.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const imageData = new ImageData(
      frame.data instanceof Uint8ClampedArray ? frame.data : new Uint8ClampedArray(frame.data),
      frame.width,
      frame.height
    );
    ctx.putImageData(imageData, 0, 0);
    return createFrameFromCanvas(canvas);
  }

  function describeFrame(frame) {
    if (!frame) return null;
    return {
      kind: frame.kind,
      width: frame.width,
      height: frame.height,
    };
  }

  return {
    createFrameFromCanvas,
    createFrameFromBuffer,
    createFrameFromSource,
    cloneFrame,
    getFramePixels,
    ensureCanvasFrame,
    describeFrame,
  };
});
```

## A.4. Image analysis and quality assessment

LumaTrace contains three separate measurement layers. They must not be treated as one quality score.

1. `core/analysis.js` computes brightness, contrast, and saturation percentages from a downscaled sample and recommends a basic method for Auto mode.
2. `core/quality/quality-metrics.js` computes reference-free diagnostics after a successful enhancement: Tenengrad sharpness, Immerkaer noise estimate, RMS contrast, p5–p95 range, clipping, and resolution.
3. `core/quality/nafnet-quality-gates.js` checks the raw NAFNet tensor for numerical safety before a result is published.

None of these layers computes PSNR or SSIM. Those reference metrics belong to the research toolkit, not to the production Compare page.


### Listing A.7 — Statistical analysis and Auto recommendation

Source file: `core/analysis.js`

Purpose: This module measures mean luminance, luminance standard deviation, and mean saturation on a sample whose width is at most 500 pixels. recommendMethod selects brightness, contrast, saturation, or balanced mode. The analysis does not modify the source image.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — statistical image analysis and enhancement recommendation.
 * Uses simple pixel statistics (not advanced computer vision / AI).
 */
(function (root, factory) {
  const api = factory();
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Compute brightness / contrast / saturation metrics from RGBA pixel data.
   * @param {Uint8ClampedArray|Uint8Array|number[]} data
   * @param {number} [pixelCount]
   * @returns {{mean:number,sd:number,satMean:number,brightness:number,contrast:number,saturation:number}}
   */
  function computeMetrics(data, pixelCount) {
    const n = pixelCount != null ? pixelCount : data.length / 4;
    if (!n || data.length < 4) {
      return {
        mean: 0,
        sd: 0,
        satMean: 0,
        brightness: 0,
        contrast: 0,
        saturation: 0,
      };
    }

    let sum = 0;
    let sum2 = 0;
    let sat = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      sum += y;
      sum2 += y * y;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      sat += max ? (max - min) / max : 0;
    }

    const mean = sum / n;
    const sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    const satMean = sat / n;

    return {
      mean,
      sd,
      satMean,
      brightness: Math.round((mean / 255) * 100),
      contrast: Math.round((sd / 128) * 100),
      saturation: Math.round(satMean * 100),
    };
  }

  /**
   * Recommend a conventional enhancement method from metrics.
   * @param {{mean:number,sd:number,satMean:number}} metrics
   * @returns {{method:string,title:string,description:string}}
   */
  function recommendMethod(metrics) {
    const mean = metrics.mean;
    const sd = metrics.sd;
    const s = metrics.satMean;

    if (mean < 90) {
      return {
        method: 'brightness',
        title: 'Корекція яскравості',
        description:
          'Зображення має низьку середню яскравість. Спробуйте підняти експозицію та перевірити деталі у тінях.',
      };
    }
    if (mean > 210) {
      return {
        method: 'brightness',
        title: 'Зменшення яскравості',
        description:
          'Зображення світле. Невелике зниження яскравості може допомогти зберегти світлі ділянки.',
      };
    }
    if (sd < 45) {
      return {
        method: 'contrast',
        title: 'Підсилення контрасту',
        description:
          'Тональний розкид невеликий. Підсилення контрасту може зробити деталі виразнішими.',
      };
    }
    if (s < 0.18) {
      return {
        method: 'saturation',
        title: 'Корекція насиченості',
        description:
          'Кольори мають невисоку насиченість. Легка корекція може покращити кольорову виразність.',
      };
    }
    return {
      method: 'balanced',
      title: 'Збалансований режим',
      description:
        'Значення виглядають відносно збалансованими. Спробуйте помірне покращення.',
    };
  }

  /**
   * Analyze an HTMLImageElement / canvas source via an offscreen canvas.
   * Downscales wide images for speed (statistical sample, not full CV).
   * @param {CanvasImageSource} image
   * @param {{maxWidth?:number}} [options]
   */
  function analyzeImage(image, options) {
    const maxWidth = (options && options.maxWidth) || 500;
    const naturalWidth = image.naturalWidth || image.width;
    const naturalHeight = image.naturalHeight || image.height;
    if (!naturalWidth || !naturalHeight) {
      throw new Error('Image has invalid dimensions.');
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    canvas.width = Math.min(naturalWidth, maxWidth);
    canvas.height = Math.round((naturalHeight * canvas.width) / naturalWidth);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const metrics = computeMetrics(imageData.data);
    const recommendation = recommendMethod(metrics);
    return { metrics, recommendation };
  }

  return {
    computeMetrics,
    recommendMethod,
    analyzeImage,
  };
});
```

### Listing A.8 — Tenengrad and Immerkaer operators

Source file: `core/quality/metric-utils.js`

Purpose: These helpers implement the local operators used by the reference-free diagnostics. Tenengrad measures gradient energy. Immerkaer estimates residual high-frequency content. Both operate on luminance and do not change the image.

Excerpt, original lines 1–38. This is not the complete file.

```javascript
1|/**
2| * LumaTrace — shared helpers for reference-free image-quality diagnostics (Stage 8.1).
3| *
4| * Pure numeric utilities. No OpenCV, no ONNX, no I/O. Callers must not mutate pixel buffers.
5| *
6| * Luma weights match core/analysis.js (ITU-R BT.601) so Auto-planner brightness and these
7| * diagnostics speak the same luminance language. They are still separate APIs.
8| */
9|(function (root, factory) {
10|  const api = factory();
11|  root.LumaTrace = root.LumaTrace || {};
12|  Object.assign(root.LumaTrace, api);
13|  if (typeof module === 'object' && module.exports) {
14|    module.exports = api;
15|  }
16|})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
17|  'use strict';
18|
19|  const LUMA_WEIGHTS = Object.freeze({
20|    r: 0.299,
21|    g: 0.587,
22|    b: 0.114,
23|    standard: 'ITU-R BT.601',
24|  });
25|
26|  /** Near-black / near-white cutoffs on 8-bit luma. Applied identically to original and processed. */
27|  const CLIP_THRESHOLDS = Object.freeze({
28|    nearBlackMax: 5,
29|    nearWhiteMin: 250,
30|    unit: 'luminance-8bit',
31|  });
32|
33|  const PERCENTILE_LOW = 5;
34|  const PERCENTILE_HIGH = 95;
35|
36|  function lumaFromRgb(r, g, b) {
37|    return LUMA_WEIGHTS.r * r + LUMA_WEIGHTS.g * g + LUMA_WEIGHTS.b * b;
38|  }
```

Excerpt, original lines 138–171. This is not the complete file.

```javascript
138|  /**
139|   * Classical Tenengrad energy at an interior pixel: Gx² + Gy² of a 3×3 Sobel on luma.
140|   */
141|  function tenengradAt(data, width, x, y) {
142|    const a = lumaAt(data, width, x - 1, y - 1);
143|    const b = lumaAt(data, width, x, y - 1);
144|    const c = lumaAt(data, width, x + 1, y - 1);
145|    const d = lumaAt(data, width, x - 1, y);
146|    const f = lumaAt(data, width, x + 1, y);
147|    const g = lumaAt(data, width, x - 1, y + 1);
148|    const h = lumaAt(data, width, x, y + 1);
149|    const i = lumaAt(data, width, x + 1, y + 1);
150|    const gx = -a + c - 2 * d + 2 * f - g + i;
151|    const gy = -a - 2 * b - c + g + 2 * h + i;
152|    return gx * gx + gy * gy;
153|  }
154|
155|  /**
156|   * Immerkaer (1996) Laplacian |I*N| at an interior pixel.
157|   * N = [[1,-2,1],[-2,4,-2],[1,-2,1]]
158|   */
159|  function immerkaerAbsAt(data, width, x, y) {
160|    const a = lumaAt(data, width, x - 1, y - 1);
161|    const b = lumaAt(data, width, x, y - 1);
162|    const c = lumaAt(data, width, x + 1, y - 1);
163|    const d = lumaAt(data, width, x - 1, y);
164|    const e = lumaAt(data, width, x, y);
165|    const f = lumaAt(data, width, x + 1, y);
166|    const g = lumaAt(data, width, x - 1, y + 1);
167|    const h = lumaAt(data, width, x, y + 1);
168|    const i = lumaAt(data, width, x + 1, y + 1);
169|    const conv = a - 2 * b + c - 2 * d + 4 * e - 2 * f + g - 2 * h + i;
170|    return conv < 0 ? -conv : conv;
171|  }
```

### Listing A.9 — Reference-free quality metrics and comparison

Source file: `core/quality/quality-metrics.js`

Purpose: computeImageQualityMetrics evaluates one frame. compareImageQualityMetrics compares original and processed frames and records that a resolution change makes sharpness and noise not directly comparable. The module states that the indicators are not a universal quality score.

Excerpt, original lines 1–10. This is not the complete file.

```javascript
1|/**
2| * LumaTrace — reference-free image-quality diagnostics (Stage 8.1).
3| *
4| * Evaluates a single ImageFrame, or original vs processed, without a reference photograph.
5| * These are objective indicators (sharpness energy, estimated residual, contrast, range,
6| * clipping, size). They are NOT a universal perceptual quality score and MUST NOT be
7| * averaged into one.
8| *
9| * Dependencies: image-frame.js (getFramePixels), metric-utils.js.
10| * No OpenCV, no ONNX, no network. Pixel buffers are read-only.
```

Excerpt, original lines 173–336. This is not the complete file.

```javascript
173|  function scanNeighborhood(data, width, height) {
174|    const utils = LT();
175|    let tenengradSum = 0;
176|    let immerkaerSum = 0;
177|    let count = 0;
178|    if (width < 3 || height < 3) {
179|      return { tenengradSum: 0, immerkaerSum: 0, count: 0 };
180|    }
181|    for (let y = 1; y < height - 1; y += 1) {
182|      for (let x = 1; x < width - 1; x += 1) {
183|        if (!utils.neighborhoodOpaque(data, width, x, y)) continue;
184|        tenengradSum += utils.tenengradAt(data, width, x, y);
185|        immerkaerSum += utils.immerkaerAbsAt(data, width, x, y);
186|        count += 1;
187|      }
188|    }
189|    return { tenengradSum: tenengradSum, immerkaerSum: immerkaerSum, count: count };
190|  }
191|
192|  function computeImageQualityMetrics(frame) {
193|    const started = now();
194|    const utils = LT();
195|    const clip = utils.IMAGE_QUALITY_CLIP_THRESHOLDS;
196|    const luma = utils.IMAGE_QUALITY_LUMA_WEIGHTS;
197|    const pLow = utils.IMAGE_QUALITY_PERCENTILE_LOW;
198|    const pHigh = utils.IMAGE_QUALITY_PERCENTILE_HIGH;
199|    const read = readPixels(frame);
200|    if (!read.ok) return read;
201|
202|    const width = read.width;
203|    const height = read.height;
204|    const data = read.data;
205|    const pixelCount = width * height;
206|    const scan = scanOpaque(data, width, height, clip);
207|    const dimensions = {
208|      width: width,
209|      height: height,
210|      pixelCount: pixelCount,
211|      megapixels: pixelCount / 1e6,
212|    };
213|
214|    const coverage = {
215|      opaquePixelCount: scan.opaque,
216|      transparentPixelCount: scan.transparent,
217|      totalPixelCount: pixelCount,
218|      grayscale: scan.grayscale,
219|      ignoredTransparent: true,
220|      transparentRule: 'alpha === 0 is ignored; partial alpha is included',
221|    };
222|
223|    const meta = {
224|      version: VERSION,
225|      durationMs: 0,
226|      lumaWeights: luma,
227|      clipThresholds: clip,
228|      percentiles: { low: pLow, high: pHigh },
229|      referenceFree: true,
230|      isQualityScore: false,
231|    };
232|
233|    if (scan.opaque <= 0) {
234|      const empty = emptyPhotometric('No opaque pixels (all fully transparent or empty coverage).');
235|      meta.durationMs = now() - started;
236|      return {
237|        ok: true,
238|        code: 'NO_OPAQUE_PIXELS',
239|        message: 'No opaque pixels to evaluate.',
240|        metrics: Object.assign({ dimensions: dimensions }, empty),
241|        coverage: coverage,
242|        meta: meta,
243|      };
244|    }
245|
246|    const mean = scan.sum / scan.opaque;
247|    const variance = Math.max(0, scan.sum2 / scan.opaque - mean * mean);
248|    const rms01 = Math.sqrt(variance) / 255;
249|    const p5 = utils.percentileFromHistogram(scan.hist, scan.opaque, pLow);
250|    const p95 = utils.percentileFromHistogram(scan.hist, scan.opaque, pHigh);
251|    const p1 = utils.percentileFromHistogram(scan.hist, scan.opaque, 1);
252|    const p99 = utils.percentileFromHistogram(scan.hist, scan.opaque, 99);
253|    const span = p5 != null && p95 != null ? p95 - p5 : null;
254|    const percentileContrast = span != null ? span / 255 : null;
255|
256|    const hood = scanNeighborhood(data, width, height);
257|    const sharpnessAvailable = hood.count > 0;
258|    const sharpnessValue = sharpnessAvailable ? hood.tenengradSum / hood.count : null;
259|    const noiseValue = sharpnessAvailable ? IMMERKAER_SCALE * (hood.immerkaerSum / hood.count) : null;
260|    const hoodReason = sharpnessAvailable
261|      ? null
262|      : 'Need a 3×3 fully opaque neighborhood (image too small, or interior pixels transparent).';
263|
264|    meta.durationMs = now() - started;
265|
266|    return {
267|      ok: true,
268|      code: null,
269|      message: null,
270|      metrics: {
271|        sharpness: {
272|          id: 'sharpness',
273|          method: 'Tenengrad',
274|          value: sharpnessValue,
275|          available: sharpnessAvailable,
276|          unit: 'mean squared Sobel magnitude on 8-bit luma',
277|          sampleCount: hood.count,
278|          notes:
279|            hoodReason ||
280|            'Mean of Gx²+Gy² (3×3 Sobel) on BT.601 luma. Higher means stronger local gradients (edges, texture, or noise) — not a perceptual quality score. A 1-pixel checkerboard can cancel in Sobel (Nyquist).',
281|        },
282|        noiseLevel: {
283|          id: 'noiseLevel',
284|          method: 'Immerkaer1996',
285|          value: noiseValue,
286|          available: sharpnessAvailable,
287|          unit: 'estimated Gaussian σ on 8-bit luma',
288|          sampleCount: hood.count,
289|          notes:
290|            hoodReason ||
291|            'Immerkaer (1996) Laplacian estimator. Linear ramps cancel; texture and edges inflate the estimate. Not a count of every high-frequency detail.',
292|        },
293|        contrast: {
294|          rms: {
295|            value: rms01,
296|            available: true,
297|            unit: 'RMS of luma in [0, 1]',
298|            notes: 'Peli (1990) RMS contrast: std(Y)/255 on opaque pixels. Higher is not automatically better.',
299|          },
300|          percentile: {
301|            value: percentileContrast,
302|            available: percentileContrast != null,
303|            unit: '(p95 − p5) / 255',
304|            pLow: pLow,
305|            pHigh: pHigh,
306|            notes: 'Robust span of luma, less sensitive to isolated pixels than min/max.',
307|          },
308|        },
309|        dynamicRange: {
310|          span: span,
311|          available: span != null,
312|          unit: '8-bit luma',
313|          pLow: p5,
314|          pHigh: p95,
315|          p1: p1,
316|          p99: p99,
317|          min: scan.minY,
318|          max: scan.maxY,
319|          mean: mean,
320|          notes: 'Primary span is p95−p5. A larger range is not automatically a better image.',
321|        },
322|        clipping: {
323|          nearBlackPct: (100 * scan.black) / scan.opaque,
324|          nearWhitePct: (100 * scan.white) / scan.opaque,
325|          nearBlackCount: scan.black,
326|          nearWhiteCount: scan.white,
327|          available: true,
328|          thresholds: clip,
329|          notes: 'Percent of opaque pixels with luma ≤ 5 (near-black) or ≥ 250 (near-white).',
330|        },
331|        dimensions: dimensions,
332|      },
333|      coverage: coverage,
334|      meta: meta,
335|    };
336|  }
```

Excerpt, original lines 416–529. This is not the complete file.

```javascript
416|  function compareImageQualityMetrics(originalFrame, processedFrame) {
417|    const original = computeImageQualityMetrics(originalFrame);
418|    if (!original.ok) {
419|      return {
420|        ok: false,
421|        code: original.code,
422|        message: 'Original: ' + original.message,
423|        original: original,
424|        processed: null,
425|        comparison: null,
426|      };
427|    }
428|    const processed = computeImageQualityMetrics(processedFrame);
429|    if (!processed.ok) {
430|      return {
431|        ok: false,
432|        code: processed.code,
433|        message: 'Processed: ' + processed.message,
434|        original: original,
435|        processed: processed,
436|        comparison: null,
437|      };
438|    }
439|
440|    const ow = original.metrics.dimensions.width;
441|    const oh = original.metrics.dimensions.height;
442|    const pw = processed.metrics.dimensions.width;
443|    const ph = processed.metrics.dimensions.height;
444|    const opx = original.metrics.dimensions.pixelCount;
445|    const ppx = processed.metrics.dimensions.pixelCount;
446|    const resolutionChanged = ow !== pw || oh !== ph;
447|    const scaleX = ow ? pw / ow : null;
448|    const scaleY = oh ? ph / oh : null;
449|    const pixelCountRatio = opx ? ppx / opx : null;
450|    const looksLikeX4 =
451|      scaleX != null && scaleY != null && Math.abs(scaleX - 4) < 1e-9 && Math.abs(scaleY - 4) < 1e-9;
452|
453|    const notes = [
454|      'These indicators are not a universal quality score. An increase is not always an improvement.',
455|    ];
456|    if (resolutionChanged) {
457|      notes.push(
458|        'Output dimensions differ from the original. Sharpness (Tenengrad) and Immerkaer noise live on the pixel grid and are not directly comparable across resolutions. Clipping percentages remain comparable. RMS contrast and percentile range are only weakly comparable.'
459|      );
460|    }
461|    if (looksLikeX4) {
462|      notes.push(
463|        'Pixel count increased 16× (scale 4 on each side), consistent with AI Upscale ×4. Prefer clipping and dimension fields for before/after; treat gradient and noise deltas as diagnostic only.'
464|      );
465|    }
466|
467|    const resFlag = { resolutionChanged: resolutionChanged };
468|
469|    return {
470|      ok: true,
471|      code: null,
472|      message: null,
473|      original: original,
474|      processed: processed,
475|      comparison: {
476|        sharpness: deltaEntry(original.metrics.sharpness.value, processed.metrics.sharpness.value, {
477|          id: 'sharpness',
478|          crossResolution: 'no',
479|          resolutionChanged: resolutionChanged,
480|        }),
481|        noiseLevel: deltaEntry(original.metrics.noiseLevel.value, processed.metrics.noiseLevel.value, {
482|          id: 'noiseLevel',
483|          crossResolution: 'no',
484|          resolutionChanged: resolutionChanged,
485|        }),
486|        contrastRms: deltaEntry(original.metrics.contrast.rms.value, processed.metrics.contrast.rms.value, {
487|          id: 'contrastRms',
488|          crossResolution: 'caution',
489|          resolutionChanged: resolutionChanged,
490|        }),
491|        contrastPercentile: deltaEntry(
492|          original.metrics.contrast.percentile.value,
493|          processed.metrics.contrast.percentile.value,
494|          { id: 'contrastPercentile', crossResolution: 'caution', resolutionChanged: resolutionChanged }
495|        ),
496|        dynamicRange: deltaEntry(original.metrics.dynamicRange.span, processed.metrics.dynamicRange.span, {
497|          id: 'dynamicRange',
498|          crossResolution: 'caution',
499|          resolutionChanged: resolutionChanged,
500|        }),
501|        clippingBlack: deltaEntry(
502|          original.metrics.clipping.nearBlackPct,
503|          processed.metrics.clipping.nearBlackPct,
504|          { id: 'clippingBlack', crossResolution: 'yes', resolutionChanged: resolutionChanged }
505|        ),
506|        clippingWhite: deltaEntry(
507|          original.metrics.clipping.nearWhitePct,
508|          processed.metrics.clipping.nearWhitePct,
509|          { id: 'clippingWhite', crossResolution: 'yes', resolutionChanged: resolutionChanged }
510|        ),
511|        dimensions: {
512|          original: original.metrics.dimensions,
513|          processed: processed.metrics.dimensions,
514|          changed: resolutionChanged,
515|          scaleX: scaleX,
516|          scaleY: scaleY,
517|          pixelCountRatio: pixelCountRatio,
518|          looksLikeUpscaleX4: looksLikeX4,
519|          comparable: 'yes',
520|          interpretation: resolutionChanged
521|            ? 'Spatial size changed. Pixel-grid metrics (sharpness, noise) are not like-for-like.'
522|            : 'Spatial size is unchanged.',
523|        },
524|      },
525|      resolutionChanged: resolutionChanged,
526|      notes: notes,
527|      meta: Object.assign({ version: VERSION, referenceFree: true, isQualityScore: false }, resFlag),
528|    };
529|  }
```

## A.5. Processing engine and method registry

The engine facade creates a registry, registers the production methods, and maps UI selections onto pipeline steps. The registry stores method metadata, parameter validation, and the process function. The pipeline runs steps in order, preserves the original frame, and returns a ProcessingResult. Synchronous methods return a result immediately. AI methods return a Promise.

UI mapping is not identical to the atomic registry entries. Selecting Auto, Brightness, Contrast, Saturation, Sharp, or Balanced builds one `basic-adjust` step. The atomic methods `brightness`, `contrast`, `saturation`, `sharp`, and `balanced` remain registered for direct engine calls and tests. The `auto` method is a planner: its process function throws if it is invoked directly.


### Listing A.10 — Standardized processing result

Source file: `core/result.js`

Purpose: ProcessingResult records success or failure, the output frame, step records, errors, and metadata. Failed results carry a null image so a previous successful canvas is not replaced by a partial output.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — standardized enhancement / pipeline result objects.
 */
(function (root, factory) {
  const api = factory();
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * @typedef {object} ProcessingResult
   * @property {boolean} ok
   * @property {object|null} image          Final frame (or null on failure)
   * @property {object[]} steps             Executed / attempted step records
   * @property {object[]} errors
   * @property {object} meta
   */

  /**
   * @param {object} partial
   * @returns {ProcessingResult}
   */
  function createProcessingResult(partial) {
    const input = partial || {};
    return {
      ok: !!input.ok,
      image: input.image || null,
      steps: Array.isArray(input.steps) ? input.steps.slice() : [],
      errors: Array.isArray(input.errors) ? input.errors.slice() : [],
      meta: Object.assign(
        {
          engine: 'lumatrace-enhancement',
          version: 2,
        },
        input.meta || {}
      ),
    };
  }

  function createSuccessResult(image, steps, meta) {
    return createProcessingResult({
      ok: true,
      image: image,
      steps: steps || [],
      errors: [],
      meta: meta,
    });
  }

  function createErrorResult(errors, steps, meta) {
    const list = Array.isArray(errors) ? errors : [errors];
    return createProcessingResult({
      ok: false,
      image: null,
      steps: steps || [],
      errors: list.map(normalizeError),
      meta: meta,
    });
  }

  function normalizeError(err) {
    if (!err) return { message: 'Unknown processing error.' };
    if (typeof err === 'string') return { message: err };
    return {
      message: err.message || String(err),
      code: err.code || undefined,
      methodId: err.methodId || undefined,
      stepIndex: typeof err.stepIndex === 'number' ? err.stepIndex : undefined,
    };
  }

  return {
    createProcessingResult,
    createSuccessResult,
    createErrorResult,
    normalizeError,
  };
});
```

### Listing A.11 — Method registry

Source file: `core/registry.js`

Purpose: The registry validates method definitions, rejects duplicate identifiers, and exposes lookup, listing, parameter validation, and compatibility checks. New production methods are added by registration rather than by rewriting the pipeline.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — enhancement method registry.
 */
(function (root, factory) {
  const api = factory();
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const REQUIRED_FIELDS = [
    'id',
    'name',
    'description',
    'category',
    'parameters',
    'defaults',
    'validateParams',
    'process',
  ];

  /**
   * Validate a method definition before registration.
   * @param {object} method
   * @returns {{ok:true}|{ok:false,errors:string[]}}
   */
  function validateMethodDefinition(method) {
    const errors = [];
    if (!method || typeof method !== 'object') {
      return { ok: false, errors: ['Method definition must be an object.'] };
    }
    for (const field of REQUIRED_FIELDS) {
      if (method[field] == null) errors.push('Missing required field: ' + field);
    }
    if (method.id != null && (typeof method.id !== 'string' || !method.id.trim())) {
      errors.push('Method id must be a non-empty string.');
    }
    if (method.parameters != null && typeof method.parameters !== 'object') {
      errors.push('parameters must be an object map.');
    }
    if (method.defaults != null && typeof method.defaults !== 'object') {
      errors.push('defaults must be an object.');
    }
    if (method.validateParams != null && typeof method.validateParams !== 'function') {
      errors.push('validateParams must be a function.');
    }
    if (method.process != null && typeof method.process !== 'function') {
      errors.push('process must be a function.');
    }
    if (method.isCompatible != null && typeof method.isCompatible !== 'function') {
      errors.push('isCompatible must be a function when provided.');
    }
    return errors.length ? { ok: false, errors: errors } : { ok: true };
  }

  /**
   * Generic numeric parameter validator helper for method authors.
   */
  function validateNumericParams(paramDefs, input, defaults) {
    const src = Object.assign({}, defaults || {}, input || {});
    const out = {};
    const errors = [];

    for (const key of Object.keys(paramDefs || {})) {
      const def = paramDefs[key];
      let value = src[key];
      if (value == null || value === '') value = def.default;
      const num = Number(value);
      if (!Number.isFinite(num)) {
        errors.push('Parameter "' + key + '" must be a finite number.');
        continue;
      }
      if (def.min != null && num < def.min) {
        errors.push('Parameter "' + key + '" is below minimum (' + def.min + ').');
        continue;
      }
      if (def.max != null && num > def.max) {
        errors.push('Parameter "' + key + '" is above maximum (' + def.max + ').');
        continue;
      }
      out[key] = num;
    }

    return errors.length ? { ok: false, errors: errors, params: null } : { ok: true, errors: [], params: out };
  }

  function createRegistry() {
    const methods = new Map();

    return {
      /**
       * @param {object} method
       */
      register(method) {
        const check = validateMethodDefinition(method);
        if (!check.ok) {
          const err = new Error('Invalid method definition: ' + check.errors.join(' '));
          err.code = 'INVALID_METHOD';
          err.details = check.errors;
          throw err;
        }
        const id = method.id.trim();
        if (methods.has(id)) {
          const err = new Error('Method already registered: ' + id);
          err.code = 'DUPLICATE_METHOD';
          throw err;
        }
        const frozen = Object.freeze(
          Object.assign({}, method, {
            id: id,
            parameters: Object.freeze(Object.assign({}, method.parameters)),
            defaults: Object.freeze(Object.assign({}, method.defaults)),
          })
        );
        methods.set(id, frozen);
        return frozen;
      },

      get(id) {
        return methods.get(id) || null;
      },

      has(id) {
        return methods.has(id);
      },

      list() {
        return Array.from(methods.values()).map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description,
          category: m.category,
          workerCapable: !!m.workerCapable,
          parameters: m.parameters,
          defaults: m.defaults,
        }));
      },

      getParameters(id) {
        const method = methods.get(id);
        return method ? method.parameters : null;
      },

      /**
       * @param {string} id
       * @param {{width?:number,height?:number,kind?:string}|null} imageInfo
       */
      isCompatible(id, imageInfo) {
        const method = methods.get(id);
        if (!method) {
          return { ok: false, reason: 'Unknown method: ' + id };
        }
        if (typeof method.isCompatible === 'function') {
          return method.isCompatible(imageInfo || null);
        }
        if (!imageInfo || !imageInfo.width || !imageInfo.height) {
          return { ok: false, reason: 'Image dimensions are required.' };
        }
        return { ok: true };
      },

      validateParams(id, params) {
        const method = methods.get(id);
        if (!method) {
          return { ok: false, errors: ['Unknown method: ' + id], params: null };
        }
        return method.validateParams.call(method, params || {});
      },

      clear() {
        methods.clear();
      },

      get size() {
        return methods.size;
      },
    };
  }

  return {
    REQUIRED_FIELDS,
    validateMethodDefinition,
    validateNumericParams,
    createRegistry,
  };
});
```

### Listing A.12 — Sequential processing pipeline

Source file: `core/pipeline.js`

Purpose: The pipeline clones the original frame unless the first method declares preservesInput. Each step is checked for compatibility and parameter validity, then executed. Asynchronous process functions cause the pipeline to return a Promise and continue after settlement.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — sequential enhancement pipeline.
 * Each step receives the previous output and must return a new frame.
 * The original frame is never mutated.
 *
 * Synchronous methods keep the original synchronous contract: runPipeline returns a
 * ProcessingResult. When a method's process() returns a Promise (e.g. worker-backed
 * AI Upscale), runPipeline returns Promise<ProcessingResult> and continues the remaining
 * steps after it settles.
 *
 * Optional method flags:
 *   sourceOnly      — must be the first step (operates on the original source image).
 *   preservesInput  — never mutates its input, so the original need not be cloned for it.
 * process() may report per-step metadata through context.setStepMeta(meta).
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function api() {
    return root.LumaTrace || {};
  }

  function isThenable(value) {
    return !!value && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function';
  }

  /**
   * @param {object} originalFrame
   * @param {Array<{methodId:string,params?:object}>} steps
   * @param {{registry:object, context?:object, cloneOriginal?:boolean}} options
   * @returns {object|Promise<object>} ProcessingResult (a Promise if any step is asynchronous)
   */
  function runPipeline(originalFrame, steps, options) {
    const LT = api();
    const registry = options && options.registry;
    const createErrorResult = LT.createErrorResult;
    const createSuccessResult = LT.createSuccessResult;
    const cloneFrame = LT.cloneFrame;
    const describeFrame = LT.describeFrame;

    if (!createErrorResult || !createSuccessResult || !cloneFrame) {
      throw new Error('Pipeline dependencies are missing. Load result.js and image-frame.js first.');
    }
    if (!registry) {
      return createErrorResult('Pipeline requires a method registry.');
    }
    if (!originalFrame) {
      return createErrorResult('Original image frame is required.');
    }
    if (!Array.isArray(steps)) {
      return createErrorResult('Pipeline steps must be an array.');
    }
    if (steps.length === 0) {
      return createErrorResult('Pipeline requires at least one step.');
    }

    const originalSnapshot = describeFrame(originalFrame);
    const firstMethod = steps[0] && typeof steps[0].methodId === 'string' ? registry.get(steps[0].methodId) : null;
    const shouldClone = (!options || options.cloneOriginal !== false) && !(firstMethod && firstMethod.preservesInput === true);
    const executed = [];
    const methodMeta = {};
    const context = Object.assign({}, (options && options.context) || {}, {
      registry: registry,
      original: originalFrame,
    });

    function fail(error, i) {
      const meta = { original: originalSnapshot, abortedAt: i };
      if (Object.keys(methodMeta).length) meta.methodMeta = methodMeta;
      return createErrorResult(Object.assign({ stepIndex: i }, error), executed, meta);
    }

    function acceptOutput(output, inputFrame, methodId, stepRecord) {
      if (!output || !output.width || !output.height) {
        throw new Error('Method "' + methodId + '" returned an invalid frame.');
      }
      if (output === inputFrame) {
        throw new Error('Method "' + methodId + '" must return a new frame and must not reuse the input object.');
      }
      stepRecord.ok = true;
      executed.push(stepRecord);
      return output;
    }

    function runFrom(start, current) {
      for (let i = start; i < steps.length; i++) {
        const step = steps[i] || {};
        const methodId = step.methodId;
        const stepRecord = {
          index: i,
          methodId: methodId || null,
          ok: false,
          params: null,
          error: null,
        };

        if (!methodId || typeof methodId !== 'string') {
          stepRecord.error = 'Step is missing methodId.';
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'INVALID_STEP' }, i);
        }

        const method = registry.get(methodId);
        if (!method) {
          stepRecord.error = 'Unknown method: ' + methodId;
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'UNKNOWN_METHOD', methodId: methodId }, i);
        }

        if (method.sourceOnly === true && i !== 0) {
          stepRecord.error = 'Method "' + methodId + '" processes the original source image and must be the first step.';
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'INVALID_STEP', methodId: methodId }, i);
        }

        const imageInfo = describeFrame(current);
        const compatibility = registry.isCompatible(methodId, imageInfo);
        if (!compatibility.ok) {
          stepRecord.error = compatibility.reason || 'Method is incompatible with the image.';
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'INCOMPATIBLE', methodId: methodId }, i);
        }

        const validation = method.validateParams.call(method, step.params || {});
        if (!validation.ok) {
          stepRecord.error = (validation.errors || ['Invalid parameters.']).join(' ');
          stepRecord.params = step.params || {};
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'INVALID_PARAMS', methodId: methodId }, i);
        }

        stepRecord.params = validation.params;
        const inputFrame = current;
        context.stepIndex = i;
        context.setStepMeta = function (meta) {
          stepRecord.meta = meta;
          methodMeta[methodId] = meta;
        };

        let output;
        try {
          output = method.process.call(method, inputFrame, validation.params, context);
          if (!isThenable(output)) current = acceptOutput(output, inputFrame, methodId, stepRecord);
        } catch (err) {
          stepRecord.error = err && err.message ? err.message : String(err);
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'PROCESS_FAILED', methodId: methodId }, i);
        }

        if (isThenable(output)) {
          const index = i;
          return Promise.resolve(output).then(
            function (asyncOutput) {
              let next;
              try {
                next = acceptOutput(asyncOutput, inputFrame, methodId, stepRecord);
              } catch (err) {
                stepRecord.error = err.message;
                executed.push(stepRecord);
                return fail({ message: stepRecord.error, code: 'PROCESS_FAILED', methodId: methodId }, index);
              }
              return runFrom(index + 1, next);
            },
            function (err) {
              stepRecord.error = err && err.message ? err.message : String(err);
              executed.push(stepRecord);
              // Asynchronous methods report specific codes (CANCELLED, WORKER_*, SR_*, …).
              const code = err && typeof err.code === 'string' ? err.code : 'PROCESS_FAILED';
              return fail({ message: stepRecord.error, code: code, methodId: methodId }, index);
            }
          );
        }
      }

      const meta = {
        original: originalSnapshot,
        stepCount: executed.length,
        methodIds: executed.map((s) => s.methodId),
      };
      if (Object.keys(methodMeta).length) meta.methodMeta = methodMeta;
      return createSuccessResult(current, executed, meta);
    }

    return runFrom(0, shouldClone ? cloneFrame(originalFrame) : originalFrame);
  }

  return {
    runPipeline,
  };
});
```

### Listing A.13 — Enhancement engine facade

Source file: `core/engine.js`

Purpose: The engine registers built-in, CLAHE, denoising, Unsharp Mask, AI Upscale, and NAFNet methods. planUiEnhancementSteps maps the selected UI method to pipeline steps. runUiEnhancementAsync supersedes an earlier request so a stale result cannot replace a newer one. AI Upscale and NAFNet use separate providers and Workers.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — enhancement engine facade (registry + pipeline + UI preset mapping).
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  /**
   * Map Stage 1 UI method + sliders onto pipeline steps.
   * Preserves existing combined-adjustment behaviour via basic-adjust.
   */
  function planUiEnhancementSteps(methodId, sliders, metricsDisplay) {
    const api = LT();
    let active = methodId || 'balanced';
    if (active === 'auto') {
      // Caller should resolve auto via analysis first; fallback to balanced.
      active = 'balanced';
    }

    // OpenCV methods use registered processors; core validateParams remains authoritative.
    if (active === 'clahe') {
      const src = sliders || {};
      const defaults =
        (api.CLAHE_DEFAULTS && {
          clipLimit: api.CLAHE_DEFAULTS.clipLimit,
          tileGridSize: api.CLAHE_DEFAULTS.tileGridSize,
        }) || { clipLimit: 2, tileGridSize: 8 };
      return [
        {
          methodId: 'clahe',
          params: {
            clipLimit: src.clipLimit != null ? src.clipLimit : defaults.clipLimit,
            tileGridSize: src.tileGridSize != null ? src.tileGridSize : defaults.tileGridSize,
          },
          uiMethod: 'clahe',
        },
      ];
    }

    if (active === 'median-blur') {
      const src = sliders || {};
      const defaults = (api.MEDIAN_DEFAULTS && { kernelSize: api.MEDIAN_DEFAULTS.kernelSize }) || {
        kernelSize: 3,
      };
      return [
        {
          methodId: 'median-blur',
          params: {
            kernelSize: src.kernelSize != null ? src.kernelSize : defaults.kernelSize,
          },
          uiMethod: 'median-blur',
        },
      ];
    }

    if (active === 'gaussian-blur') {
      const src = sliders || {};
      const defaults = api.GAUSSIAN_DEFAULTS || { kernelSize: 3, sigma: 0.8 };
      return [
        {
          methodId: 'gaussian-blur',
          params: {
            kernelSize: src.kernelSize != null ? src.kernelSize : defaults.kernelSize,
            sigma: src.sigma != null ? src.sigma : defaults.sigma,
          },
          uiMethod: 'gaussian-blur',
        },
      ];
    }

    if (active === 'bilateral-filter') {
      const src = sliders || {};
      const defaults = api.BILATERAL_DEFAULTS || {
        diameter: 5,
        sigmaColor: 50,
        sigmaSpace: 50,
      };
      return [
        {
          methodId: 'bilateral-filter',
          params: {
            diameter: src.diameter != null ? src.diameter : defaults.diameter,
            sigmaColor: src.sigmaColor != null ? src.sigmaColor : defaults.sigmaColor,
            sigmaSpace: src.sigmaSpace != null ? src.sigmaSpace : defaults.sigmaSpace,
          },
          uiMethod: 'bilateral-filter',
        },
      ];
    }

    if (active === 'unsharp-mask') {
      const src = sliders || {};
      const defaults = api.UNSHARP_DEFAULTS || { radius: 5, amount: 1, threshold: 2 };
      return [
        {
          methodId: 'unsharp-mask',
          params: {
            radius: src.radius != null ? src.radius : defaults.radius,
            amount: src.amount != null ? src.amount : defaults.amount,
            threshold: src.threshold != null ? src.threshold : defaults.threshold,
          },
          uiMethod: 'unsharp-mask',
        },
      ];
    }

    if (active === 'ai-upscale-x4') {
      return [{ methodId: 'ai-upscale-x4', params: {}, uiMethod: 'ai-upscale-x4' }];
    }

    if (active === 'ai-deblur-nafnet-gopro-w32') {
      return [
        {
          methodId: 'ai-deblur-nafnet-gopro-w32',
          params: {},
          uiMethod: 'ai-deblur-nafnet-gopro-w32',
        },
      ];
    }

    const resolved = api.resolveEnhancementParams(active, sliders || {}, metricsDisplay || {});
    return [
      {
        methodId: 'basic-adjust',
        params: {
          brightness: resolved.brightness,
          contrast: resolved.contrast,
          saturation: resolved.saturation,
          sharpness: resolved.sharpness,
        },
        uiMethod: active,
      },
    ];
  }

  function createEnhancementEngine(options) {
    const api = LT();
    const registry = api.createRegistry();
    if (!options || options.registerBuiltins !== false) {
      api.registerBuiltinMethods(registry);
    }
    if ((!options || options.registerClahe !== false) && typeof api.registerClaheMethod === 'function') {
      api.registerClaheMethod(registry);
    }
    if (
      (!options || options.registerDenoising !== false) &&
      typeof api.registerDenoisingMethods === 'function'
    ) {
      api.registerDenoisingMethods(registry);
    }
    if (
      (!options || options.registerDeblurring !== false) &&
      typeof api.registerDeblurringMethods === 'function'
    ) {
      api.registerDeblurringMethods(registry);
    }
    let srProvider = null;
    if (
      (!options || options.registerSuperResolution !== false) &&
      typeof api.registerSuperResolutionMethod === 'function'
    ) {
      const sr = (options && options.superResolution) || {};
      const provider =
        sr.provider ||
        (sr.client || sr.createClient
          ? api.createSuperResolutionProvider({ client: sr.client, createClient: sr.createClient })
          : null);
      srProvider = api.registerSuperResolutionMethod(registry, provider ? { provider: provider } : undefined);
    }

    let nafnetProvider = null;
    if (
      (!options || options.registerNafnetDeblur !== false) &&
      typeof api.registerNafnetDeblurMethod === 'function'
    ) {
      const nd = (options && options.nafnetDeblur) || {};
      const provider =
        nd.provider ||
        (nd.client || nd.createClient
          ? api.createNafnetDeblurProvider({ client: nd.client, createClient: nd.createClient })
          : null);
      nafnetProvider = api.registerNafnetDeblurMethod(registry, provider ? { provider: provider } : undefined);
    }

    let uiGeneration = 0;
    let uiController = null;

    function displayNameFor(methodId) {
      const method = registry.get(methodId);
      return (api.METHOD_NAMES && api.METHOD_NAMES[methodId]) || (method && method.name) || methodId;
    }

    function isThenable(value) {
      return !!value && typeof value.then === 'function';
    }

    /** Shared tail of the UI entry points: annotate and expose a canvas when a DOM exists. */
    function finishUiResult(result, methodId, requireCanvas) {
      if (!result.ok) return result;
      result.meta.uiMethod = methodId;
      result.meta.displayName = displayNameFor(methodId);
      // Convenience for existing UI: expose canvas directly
      result.canvas = result.image && result.image.canvas ? result.image.canvas : null;
      if (!result.canvas && result.image && (requireCanvas || typeof document !== 'undefined')) {
        try {
          const canvasFrame = api.ensureCanvasFrame(result.image);
          result.canvas = canvasFrame.canvas;
          result.image = canvasFrame;
        } catch (err) {
          return api.createErrorResult(err.message || String(err), result.steps, result.meta);
        }
      }
      return result;
    }

    return {
      registry: registry,

      listMethods() {
        return registry.list();
      },

      getMethod(id) {
        return registry.get(id);
      },

      /**
       * @param {object} frame
       * @param {Array<{methodId:string,params?:object}>} steps
       * @param {object} [context]
       */
      run(frame, steps, context) {
        return api.runPipeline(frame, steps, {
          registry: registry,
          context: context || {},
          cloneOriginal: true,
        });
      },

      /**
       * Run a single registered method. Returns a Promise for asynchronous methods.
       */
      runMethod(frame, methodId, params, context) {
        return this.run(frame, [{ methodId: methodId, params: params || {} }], context);
      },

      /** Always resolves with a ProcessingResult, for sync and async plans alike. */
      runAsync(frame, steps, context) {
        try {
          return Promise.resolve(this.run(frame, steps, context));
        } catch (err) {
          return Promise.reject(err);
        }
      },

      /** True when the method's process() is asynchronous (worker-backed). */
      isAsyncMethod(id) {
        const method = registry.get(id);
        return !!(method && method.async === true);
      },

      getSuperResolutionProvider() {
        return srProvider;
      },

      /** Terminates the AI Upscale worker (if this engine's provider owns one); recreated on demand. */
      releaseSuperResolution() {
        if (srProvider) srProvider.dispose();
      },

      getNafnetDeblurProvider() {
        return nafnetProvider;
      },

      /** Terminates the NAFNet deblur worker (if this engine's provider owns one); recreated on demand. */
      releaseNafnetDeblur() {
        if (nafnetProvider) nafnetProvider.dispose();
      },

      /**
       * Stage 1 UI-compatible entry point.
       * @param {{source:CanvasImageSource, methodId:string, sliders:object, metrics?:object, recommendedMethod?:string}} input
       */
      runUiEnhancement(input) {
        const source = input && input.source;
        if (!source) {
          return api.createErrorResult('Спочатку завантажте фото.');
        }

        let methodId = (input && input.methodId) || 'balanced';
        if (methodId === 'auto') {
          methodId = (input && input.recommendedMethod) || 'balanced';
        }

        let frame;
        try {
          frame = api.createFrameFromSource(source);
        } catch (err) {
          return api.createErrorResult(err.message || String(err));
        }

        const steps = planUiEnhancementSteps(methodId, input.sliders, input.metrics);
        const result = this.run(frame, steps, {
          uiMethod: methodId,
          metrics: input.metrics || null,
        });

        // Asynchronous methods (AI Upscale) yield a Promise; synchronous ones are unchanged.
        if (isThenable(result)) {
          return result.then(function (r) {
            return finishUiResult(r, methodId, true);
          });
        }
        return finishUiResult(result, methodId, true);
      },

      /**
       * Asynchronous UI entry point (always resolves with a ProcessingResult).
       * Every call supersedes the previous one: the earlier request is cancelled and, if it
       * still completes, resolves with ok=false / SUPERSEDED, so a stale image can never
       * replace a newer one.
       * @param {{source?:CanvasImageSource, frame?:object, methodId:string, sliders?:object,
       *   metrics?:object, recommendedMethod?:string, signal?:AbortSignal,
       *   onProgress?:Function, superResolution?:object, nafnetDeblur?:object}} input
       */
      runUiEnhancementAsync(input) {
        const self = this;
        const generation = ++uiGeneration;
        if (uiController) uiController.abort();
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        uiController = controller;
        const external = input && input.signal;
        const relay = function () {
          if (controller) controller.abort();
        };
        if (external) {
          if (external.aborted) relay();
          else external.addEventListener('abort', relay);
        }
        const cleanup = function () {
          if (external) external.removeEventListener('abort', relay);
          if (uiController === controller) uiController = null;
        };
        const settle = function (result, methodId) {
          cleanup();
          if (generation !== uiGeneration) {
            return api.createErrorResult(
              { message: 'Result discarded: a newer enhancement request was started.', code: 'SUPERSEDED', methodId: methodId },
              result && result.steps,
              Object.assign({}, result && result.meta, { superseded: true })
            );
          }
          return finishUiResult(result, methodId, false);
        };

        let methodId = (input && input.methodId) || 'balanced';
        if (methodId === 'auto') methodId = (input && input.recommendedMethod) || 'balanced';
        let frame = input && input.frame;
        try {
          if (!frame) {
            if (!input || !input.source) return Promise.resolve(settle(api.createErrorResult('Спочатку завантажте фото.'), methodId));
            frame = api.createFrameFromSource(input.source);
          }
          const steps = planUiEnhancementSteps(methodId, input.sliders, input.metrics);
          const run = self.run(frame, steps, {
            uiMethod: methodId,
            metrics: input.metrics || null,
            signal: controller ? controller.signal : external,
            onProgress: input.onProgress,
            superResolution: input.superResolution,
            nafnetDeblur: input.nafnetDeblur,
          });
          return Promise.resolve(run).then(
            function (r) {
              return settle(r, methodId);
            },
            function (err) {
              return settle(api.createErrorResult(err.message || String(err)), methodId);
            }
          );
        } catch (err) {
          return Promise.resolve(settle(api.createErrorResult(err.message || String(err)), methodId));
        }
      },
    };
  }

  let defaultEngine = null;

  function getDefaultEngine() {
    if (!defaultEngine) {
      defaultEngine = createEnhancementEngine();
    }
    return defaultEngine;
  }

  /**
   * Worker compatibility notes.
   * AI Upscale ×4 and AI Deblurring (NAFNet) each use a dedicated module Worker
   * (never the main thread). CSS-filter methods still run on the main thread;
   * a general OffscreenCanvas worker is deferred.
   */
  function getWorkerCompatibilityReport() {
    const engine = getDefaultEngine();
    const methods = engine.listMethods().map((listed) => engine.getMethod(listed.id) || listed);
    return {
      workerIntroduced: true,
      reason:
        'AI Upscale ×4 and AI Deblurring (NAFNet GoPro w32) each run exclusively in a dedicated Web Worker with one ONNX session (separate clients; never shared). CSS-filter methods still need Canvas/OffscreenCanvas on the main thread; a general OffscreenCanvas worker for those is deferred. Recommended later: OffscreenCanvas + transferable ImageData for remaining workerCapable methods (e.g. sharp).',
      methods: methods.map((m) => ({
        id: m.id,
        workerCapable: !!m.workerCapable,
        async: !!m.async,
      })),
      blockingRisks: [
        'basic-adjust / balanced full-resolution Canvas filter draw',
        'sharp Laplacian pass over all pixels on the main thread',
        'export toDataURL / toBlob for large images',
        'AI Upscale on large inputs (≤1 MP hard limit; 512×512 ≈ 45–60 s WASM)',
        'AI Deblurring on large inputs (≤1024×1024 hard limit; ~20 s @512², ~45 s @768², ~100 s+ @1024² WASM; non-preemptible without worker terminate)',
      ],
    };
  }

  return {
    planUiEnhancementSteps,
    createEnhancementEngine,
    getDefaultEngine,
    getWorkerCompatibilityReport,
  };
});
```

## A.6. Classical image enhancement methods

Classical methods do not load a neural model. Basic adjustments use Canvas filters and an optional Laplacian-style sharpening pass. The sharpening pass emphasises local contrast. The source comment states that it does not restore lost image information.

Unsharp Mask is also classical sharpening. It is listed in the UI under a deblurring heading, but the implementation and the interface text state that it is not blur deconvolution.


### Listing A.14 — Canvas enhancement and Laplacian-style sharpening

Source file: `core/enhance.js`

Purpose: resolveEnhancementParams fills default slider values. enhanceImage applies brightness, contrast, and saturation through Canvas filters, then optionally applies applySharpenToBuffers. That kernel is a 4-neighbour Laplacian-style boost with preserved borders and alpha. It is the implementation behind the UI sharpness control.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — conventional Canvas-based enhancement operations.
 * Sharpness uses a simple Laplacian-style local contrast boost and does not
 * restore lost image information.
 */
(function (root, factory) {
  const api = factory();
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const METHOD_NAMES = Object.freeze({
    auto: 'Авто покращення',
    brightness: 'Корекція яскравості',
    contrast: 'Підсилення контрасту',
    saturation: 'Насиченість кольорів',
    sharp: 'Підвищення різкості',
    balanced: 'Збалансований режим',
    clahe: 'CLAHE — Local Contrast Enhancement',
    'median-blur': 'Median Filter',
    'gaussian-blur': 'Gaussian Blur',
    'bilateral-filter': 'Bilateral Filter',
    'unsharp-mask': 'Unsharp Mask',
    'ai-upscale-x4': 'AI Upscale ×4',
    'ai-deblur-nafnet-gopro-w32': 'AI Deblurring',
  });

  /**
   * Resolve slider defaults for a selected method.
   * @param {string} method
   * @param {{brightness:number,contrast:number,saturation:number,sharpness:number}} sliders
   * @param {{brightness?:number}} [metricsDisplay]
   */
  function resolveEnhancementParams(method, sliders, metricsDisplay) {
    let br = Number(sliders.brightness) || 0;
    let co = Number(sliders.contrast) || 0;
    let sa = Number(sliders.saturation) || 0;
    let sh = Number(sliders.sharpness) || 0;
    const resolvedMethod = method || 'balanced';

    if (resolvedMethod === 'brightness' && br === 0) {
      const bright = metricsDisplay && metricsDisplay.brightness;
      br = bright != null && bright < 35 ? 25 : -18;
    }
    if (resolvedMethod === 'contrast' && co === 0) co = 25;
    if (resolvedMethod === 'saturation' && sa === 0) sa = 25;
    if (resolvedMethod === 'balanced') {
      if (br === 0) br = 8;
      if (co === 0) co = 12;
      if (sa === 0) sa = 8;
    }
    if (resolvedMethod === 'sharp' && sh === 0) sh = 45;

    return { method: resolvedMethod, brightness: br, contrast: co, saturation: sa, sharpness: sh };
  }

  /**
   * Apply unsharp-style Laplacian boost on RGBA buffers.
   * Border pixels are preserved from the source (fixes black/transparent rim).
   * @param {Uint8ClampedArray|Uint8Array} src
   * @param {Uint8ClampedArray|Uint8Array} dst
   * @param {number} width
   * @param {number} height
   * @param {number} sharpness 0..100
   */
  function applySharpenToBuffers(src, dst, width, height, sharpness) {
    if (dst !== src) {
      dst.set(src);
    } else {
      // Work on a copy if in-place was requested incorrectly.
      src = new Uint8ClampedArray(src);
      dst.set(src);
    }

    if (!sharpness || width < 3 || height < 3) {
      return dst;
    }

    const amount = (sharpness / 100) * 0.65;
    const a = src;
    const b = dst;

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = (y * width + x) * 4;
        for (let k = 0; k < 3; k++) {
          const center = a[i + k];
          const up = a[i - width * 4 + k];
          const down = a[i + width * 4 + k];
          const left = a[i - 4 + k];
          const right = a[i + 4 + k];
          b[i + k] = Math.max(
            0,
            Math.min(255, center + amount * (4 * center - up - down - left - right))
          );
        }
        b[i + 3] = a[i + 3];
      }
    }

    return dst;
  }

  /**
   * Enhance an HTML image into a new canvas.
   * @param {CanvasImageSource} original
   * @param {{brightness:number,contrast:number,saturation:number,sharpness:number}} params
   * @returns {HTMLCanvasElement}
   */
  function enhanceImage(original, params) {
    const width = original.naturalWidth || original.width;
    const height = original.naturalHeight || original.height;
    if (!width || !height) {
      throw new Error('Image has invalid dimensions.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const br = params.brightness || 0;
    const co = params.contrast || 0;
    const sa = params.saturation || 0;
    const sh = params.sharpness || 0;

    ctx.filter = `brightness(${100 + br / 1.5}%) contrast(${100 + co}%) saturate(${100 + sa}%)`;
    ctx.drawImage(original, 0, 0);
    ctx.filter = 'none';

    if (sh > 0) {
      const src = ctx.getImageData(0, 0, width, height);
      const out = ctx.createImageData(width, height);
      applySharpenToBuffers(src.data, out.data, width, height, sh);
      ctx.putImageData(out, 0, 0);
    }

    return canvas;
  }

  return {
    METHOD_NAMES,
    resolveEnhancementParams,
    applySharpenToBuffers,
    enhanceImage,
  };
});
```

### Listing A.15 — Built-in method registration

Source file: `core/methods/builtin.js`

Purpose: This module registers basic-adjust, brightness, contrast, saturation, sharp, balanced, and auto. The UI path uses basic-adjust for the combined classical presets. The sharp method uses the same Laplacian-style buffer kernel and requires at least a 3×3 image. The auto process function throws because Auto is resolved by the engine facade.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — register Stage 1 enhancement methods into the engine registry.
 * No new algorithms: wraps existing Canvas / buffer operations.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  function requireDom(methodId) {
    if (typeof document === 'undefined') {
      throw new Error(
        'Method "' + methodId + '" requires a browser Canvas environment.'
      );
    }
  }

  function applyCssFilters(sourceCanvas, filters) {
    requireDom('canvas-filter');
    const canvas = document.createElement('canvas');
    canvas.width = sourceCanvas.width;
    canvas.height = sourceCanvas.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.filter = filters;
    ctx.drawImage(sourceCanvas, 0, 0);
    ctx.filter = 'none';
    return canvas;
  }

  function registerBuiltinMethods(registry) {
    const api = LT();
    const validateNumericParams = api.validateNumericParams;
    const createFrameFromCanvas = api.createFrameFromCanvas;
    const createFrameFromBuffer = api.createFrameFromBuffer;
    const ensureCanvasFrame = api.ensureCanvasFrame;
    const getFramePixels = api.getFramePixels;
    const applySharpenToBuffers = api.applySharpenToBuffers;
    const enhanceImage = api.enhanceImage;

    if (!registry || !validateNumericParams) {
      throw new Error('Registry API is not available.');
    }

    function defaultCompatible(imageInfo) {
      if (!imageInfo || !imageInfo.width || !imageInfo.height) {
        return { ok: false, reason: 'Image dimensions are required.' };
      }
      return { ok: true };
    }

    // Composite method preserving Stage 1 enhanceImage behaviour.
    registry.register({
      id: 'basic-adjust',
      name: 'Базова корекція',
      description:
        'Комбінована корекція яскравості, контрасту, насиченості та різкості (поведінка Stage 1).',
      category: 'composite',
      workerCapable: false,
      parameters: {
        brightness: { type: 'number', min: -60, max: 60, default: 0, label: 'Яскравість' },
        contrast: { type: 'number', min: -50, max: 80, default: 0, label: 'Контраст' },
        saturation: { type: 'number', min: -80, max: 100, default: 0, label: 'Насиченість' },
        sharpness: { type: 'number', min: 0, max: 100, default: 0, label: 'Різкість' },
      },
      defaults: { brightness: 0, contrast: 0, saturation: 0, sharpness: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        requireDom('basic-adjust');
        const canvasFrame = ensureCanvasFrame(frame);
        const out = enhanceImage(canvasFrame.canvas, params);
        return createFrameFromCanvas(out);
      },
    });

    registry.register({
      id: 'brightness',
      name: 'Корекція яскравості',
      description: 'Для темних або пересвічених фото.',
      category: 'tone',
      workerCapable: false,
      parameters: {
        amount: { type: 'number', min: -60, max: 60, default: 0, label: 'Яскравість' },
      },
      defaults: { amount: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        const canvasFrame = ensureCanvasFrame(frame);
        const out = applyCssFilters(
          canvasFrame.canvas,
          'brightness(' + (100 + params.amount / 1.5) + '%)'
        );
        return createFrameFromCanvas(out);
      },
    });

    registry.register({
      id: 'contrast',
      name: 'Підсилення контрасту',
      description: 'Розширення тонального діапазону.',
      category: 'tone',
      workerCapable: false,
      parameters: {
        amount: { type: 'number', min: -50, max: 80, default: 0, label: 'Контраст' },
      },
      defaults: { amount: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        const canvasFrame = ensureCanvasFrame(frame);
        const out = applyCssFilters(
          canvasFrame.canvas,
          'contrast(' + (100 + params.amount) + '%)'
        );
        return createFrameFromCanvas(out);
      },
    });

    registry.register({
      id: 'saturation',
      name: 'Насиченість кольорів',
      description: 'Корекція кольорової виразності.',
      category: 'color',
      workerCapable: false,
      parameters: {
        amount: { type: 'number', min: -80, max: 100, default: 0, label: 'Насиченість' },
      },
      defaults: { amount: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        const canvasFrame = ensureCanvasFrame(frame);
        const out = applyCssFilters(
          canvasFrame.canvas,
          'saturate(' + (100 + params.amount) + '%)'
        );
        return createFrameFromCanvas(out);
      },
    });

    registry.register({
      id: 'sharp',
      name: 'Різкість',
      description:
        'Підкреслення локальних деталей (Laplacian-style). Не відновлює втрачену інформацію.',
      category: 'detail',
      workerCapable: true,
      parameters: {
        amount: { type: 'number', min: 0, max: 100, default: 0, label: 'Різкість' },
      },
      defaults: { amount: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible(imageInfo) {
        const base = defaultCompatible(imageInfo);
        if (!base.ok) return base;
        if (imageInfo.width < 3 || imageInfo.height < 3) {
          return { ok: false, reason: 'Sharpening requires at least a 3×3 image.' };
        }
        return { ok: true };
      },
      process(frame, params) {
        const pixels = getFramePixels(frame);
        const out = new Uint8ClampedArray(pixels.data.length);
        applySharpenToBuffers(
          pixels.data,
          out,
          pixels.width,
          pixels.height,
          params.amount
        );
        return createFrameFromBuffer(pixels.width, pixels.height, out);
      },
    });

    registry.register({
      id: 'balanced',
      name: 'Збалансований режим',
      description: 'М’яка корекція кількох параметрів.',
      category: 'composite',
      workerCapable: false,
      parameters: {
        brightness: { type: 'number', min: -60, max: 60, default: 8, label: 'Яскравість' },
        contrast: { type: 'number', min: -50, max: 80, default: 12, label: 'Контраст' },
        saturation: { type: 'number', min: -80, max: 100, default: 8, label: 'Насиченість' },
        sharpness: { type: 'number', min: 0, max: 100, default: 0, label: 'Різкість' },
      },
      defaults: { brightness: 8, contrast: 12, saturation: 8, sharpness: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        requireDom('balanced');
        const canvasFrame = ensureCanvasFrame(frame);
        const out = enhanceImage(canvasFrame.canvas, params);
        return createFrameFromCanvas(out);
      },
    });

    // Metadata / discovery entry for auto mode. Planning happens in the engine facade.
    registry.register({
      id: 'auto',
      name: 'Авто покращення',
      description: 'Автоматичний вибір методу за результатами аналізу.',
      category: 'meta',
      workerCapable: false,
      parameters: {},
      defaults: {},
      validateParams() {
        return { ok: true, errors: [], params: {} };
      },
      isCompatible: defaultCompatible,
      process() {
        throw new Error(
          'Method "auto" is a planner. Use runUiEnhancement / planUiEnhancementSteps instead of calling it directly in a pipeline.'
        );
      },
    });

    return registry;
  }

  return {
    registerBuiltinMethods,
  };
});
```

### Listing A.16 — Unsharp Mask sharpening

Source file: `core/methods/unsharp-mask.js`

Purpose: Unsharp Mask builds a Gaussian detail mask on luminance, suppresses differences below a threshold, and adds the scaled detail back. Parameters are radius 3, 5, 7, or 9; amount 0.1…3; and threshold 0…32. The file header states that the method is sharpening, not genuine deconvolution or deblurring.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — Unsharp Mask sharpening (not genuine deconvolution/deblurring).
 * result = original + amount × thresholded(original − GaussianBlur(original))
 * Applied on LAB luminance to avoid color shifts.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  const KERNEL_ALLOWED = [3, 5, 7, 9];

  const UNSHARP_PARAMETERS = Object.freeze({
    radius: {
      type: 'integer',
      min: 3,
      max: 9,
      default: 5,
      allowed: KERNEL_ALLOWED.slice(),
      label: 'Radius (kernel)',
      description:
        'Odd Gaussian kernel size controlling the blur radius used to form the detail mask.',
    },
    amount: {
      type: 'number',
      min: 0.1,
      max: 3,
      default: 1,
      label: 'Amount',
      description:
        'Sharpening strength. Higher values increase edge contrast and can introduce halos.',
    },
    threshold: {
      type: 'number',
      min: 0,
      max: 32,
      default: 2,
      label: 'Threshold',
      description:
        'Suppresses weak detail differences below this absolute value (0–255 scale) to reduce noise amplification.',
    },
  });

  const UNSHARP_DEFAULTS = Object.freeze({
    radius: 5,
    amount: 1,
    threshold: 2,
  });

  function validateUnsharpParams(input) {
    const api = LT();
    const src = Object.assign({}, UNSHARP_DEFAULTS, input || {});
    const errors = [];

    const kErr = api.validateOddKernel
      ? api.validateOddKernel('radius', src.radius, KERNEL_ALLOWED)
      : null;
    if (kErr) errors.push(kErr);

    const aErr = api.validateFiniteNumber
      ? api.validateFiniteNumber(
          'amount',
          src.amount,
          UNSHARP_PARAMETERS.amount.min,
          UNSHARP_PARAMETERS.amount.max
        )
      : null;
    if (aErr) errors.push(aErr);

    const tErr = api.validateFiniteNumber
      ? api.validateFiniteNumber(
          'threshold',
          src.threshold,
          UNSHARP_PARAMETERS.threshold.min,
          UNSHARP_PARAMETERS.threshold.max
        )
      : null;
    if (tErr) errors.push(tErr);

    if (errors.length) {
      return { ok: false, errors: errors, params: null };
    }
    return {
      ok: true,
      errors: [],
      params: {
        radius: Number(src.radius),
        amount: Number(src.amount),
        threshold: Number(src.threshold),
      },
    };
  }

  /**
   * Apply thresholded unsharp mask on a single-channel float Mat in place of L.
   * @returns {object} CV_8UC1 sharpened luminance Mat (tracked by caller)
   */
  function unsharpSingleChannel(cv, src8u, params, track) {
    const srcF = track(new cv.Mat());
    src8u.convertTo(srcF, cv.CV_32F);

    const blurred = track(new cv.Mat());
    const ksize = new cv.Size(params.radius, params.radius);
    // sigma=0 → OpenCV derives from kernel size (radius control).
    cv.GaussianBlur(srcF, blurred, ksize, 0, 0, cv.BORDER_DEFAULT);

    const detail = track(new cv.Mat());
    cv.subtract(srcF, blurred, detail);

    if (params.threshold > 0) {
      // Zero out weak differences to limit noise boost / fine grain halos.
      const data = detail.data32F;
      const thr = params.threshold;
      for (let i = 0; i < data.length; i++) {
        if (Math.abs(data[i]) < thr) data[i] = 0;
      }
    }

    // scale detail by amount (CV_32F); convertTo avoids allocating a constant Mat.
    const scaled = track(new cv.Mat());
    detail.convertTo(scaled, cv.CV_32F, params.amount, 0);

    const sharpened = track(new cv.Mat());
    cv.add(srcF, scaled, sharpened);

    const out8 = track(new cv.Mat());
    // Saturate cast into 8-bit to prevent uncontrolled wrapping.
    sharpened.convertTo(out8, cv.CV_8U);
    return out8;
  }

  function applyUnsharpMaskToFrame(frame, params) {
    const api = LT();
    const validation = validateUnsharpParams(params);
    if (!validation.ok) {
      throw new Error(validation.errors.join(' '));
    }
    const p = validation.params;
    const cv = api.requireOpenCvReady('Unsharp Mask');

    if (typeof cv.GaussianBlur !== 'function') {
      throw new Error('cv.GaussianBlur is unavailable in the loaded OpenCV runtime.');
    }

    return api.withOpenCvResources(function (track) {
      const converted = api.matFromFrame(cv, frame);
      const rgba = track(converted.mat);
      const alpha = api.extractAlphaMat(cv, rgba, track);

      let outRgba;

      if (converted.grayscale) {
        const gray = track(new cv.Mat());
        cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
        const sharp = unsharpSingleChannel(cv, gray, p, track);
        const rgb = track(new cv.Mat());
        cv.cvtColor(sharp, rgb, cv.COLOR_GRAY2RGB);
        outRgba = api.mergeRgbAndAlpha(cv, rgb, alpha, track);
      } else {
        // Luminance-only sharpening avoids chroma shifts.
        const rgb = track(new cv.Mat());
        cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
        const lab = track(new cv.Mat());
        cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
        const channels = track(new cv.MatVector());
        cv.split(lab, channels);
        const lChannel = channels.get(0);
        const lSharp = unsharpSingleChannel(cv, lChannel, p, track);

        const merged = track(new cv.MatVector());
        merged.push_back(lSharp);
        merged.push_back(channels.get(1));
        merged.push_back(channels.get(2));
        const labOut = track(new cv.Mat());
        cv.merge(merged, labOut);
        const rgbOut = track(new cv.Mat());
        cv.cvtColor(labOut, rgbOut, cv.COLOR_Lab2RGB);
        outRgba = api.mergeRgbAndAlpha(cv, rgbOut, alpha, track);
      }

      return api.frameFromRgbaMat(cv, outRgba);
    });
  }

  function registerUnsharpMaskMethod(registry) {
    if (!registry) throw new Error('Registry is required to register Unsharp Mask.');
    registry.register({
      id: 'unsharp-mask',
      name: 'Unsharp Mask',
      description:
        'Classical sharpening via a Gaussian detail mask. Improves apparent sharpness; it is not genuine blur deconvolution.',
      category: 'deblurring',
      workerCapable: false,
      parameters: UNSHARP_PARAMETERS,
      defaults: UNSHARP_DEFAULTS,
      validateParams: validateUnsharpParams,
      isCompatible: function (imageInfo) {
        return LT().openCvMethodCompatible(imageInfo);
      },
      process: function (frame, params) {
        return applyUnsharpMaskToFrame(frame, params);
      },
    });
    return registry;
  }

  return {
    UNSHARP_PARAMETERS: UNSHARP_PARAMETERS,
    UNSHARP_DEFAULTS: UNSHARP_DEFAULTS,
    validateUnsharpParams: validateUnsharpParams,
    applyUnsharpMaskToFrame: applyUnsharpMaskToFrame,
    registerUnsharpMaskMethod: registerUnsharpMaskMethod,
  };
});
```

### Listing A.17 — Deblurring group registration and Wiener probe

Source file: `core/methods/deblurring.js`

Purpose: registerDeblurringMethods currently registers Unsharp Mask only. NAFNet is registered separately by the engine. probeWienerSupport only checks whether OpenCV exposes DFT helpers. Wiener filtering is not implemented.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — Deblurring / sharpness group registration.
 * Unsharp Mask is sharpening. Wiener/AI are research-only unless fully implemented.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  const DEBLUR_OPENCV_IDS = Object.freeze(['unsharp-mask']);

  function registerDeblurringMethods(registry) {
    const api = LT();
    if (!registry) throw new Error('Registry is required to register deblurring methods.');
    if (typeof api.registerUnsharpMaskMethod === 'function') {
      api.registerUnsharpMaskMethod(registry);
    }
    // NAFNet AI Deblur is registered by the engine facade (like AI Upscale), not here,
    // so tests can inject an isolated provider / fake Worker client.
    return registry;
  }

  /**
   * Probe FFT / DFT APIs needed for a proper frequency-domain Wiener filter.
   */
  function probeWienerSupport(cv) {
    const names = [
      'dft',
      'idft',
      'DFT_COMPLEX_OUTPUT',
      'DFT_SCALE',
      'DFT_INVERSE',
      'DFT_REAL_OUTPUT',
      'mulSpectrums',
      'magnitude',
      'cartToPolar',
      'polarToCart',
      'getGaussianKernel',
      'filter2D',
      'flip',
      'copyMakeBorder',
      'merge',
      'split',
    ];
    const checks = {};
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      checks[n] = typeof (cv && cv[n]);
    }
    const hasDft = typeof (cv && cv.dft) === 'function';
    const hasIdft = typeof (cv && cv.idft) === 'function';
    const hasMul = typeof (cv && cv.mulSpectrums) === 'function';
    return {
      checks: checks,
      frequencyDomainReady: hasDft && hasIdft && hasMul,
      hasDft: hasDft,
      hasIdft: hasIdft,
      hasMulSpectrums: hasMul,
    };
  }

  return {
    DEBLUR_OPENCV_IDS: DEBLUR_OPENCV_IDS,
    registerDeblurringMethods: registerDeblurringMethods,
    probeWienerSupport: probeWienerSupport,
  };
});
```

## A.7. OpenCV integration

OpenCV.js is loaded once from `/vendor/opencv/opencv.js`. CLAHE, Median Filter, Gaussian Blur, Bilateral Filter, and Unsharp Mask require that runtime and run on the main thread. The adapter copies RGBA pixels into a Mat, extracts alpha, and restores alpha after filtering. Non-Local Means is not registered; the denoising module only probes whether the loaded OpenCV build exposes the corresponding functions.


### Listing A.18 — OpenCV.js loader

Source file: `core/opencv/opencv-loader.js`

Purpose: ensureOpenCv loads the local OpenCV script once and waits until the runtime is ready. Subsequent calls reuse the same initialisation. The loader does not implement enhancement algorithms.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — local OpenCV.js loader (browser).
 * Supports promise-typed cv exports and classic onRuntimeInitialized.
 * Does not initialize OpenCV more than once.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const DEFAULT_SCRIPT_URL = '/vendor/opencv/opencv.js';
  const DEFAULT_TIMEOUT_MS = 30000;

  let initPromise = null;
  let readyCv = null;
  let lastError = null;
  let state = 'idle'; // idle | loading | ready | error

  function getOpenCvState() {
    return {
      state: state,
      ready: state === 'ready',
      error: lastError,
      hasCv: !!readyCv,
    };
  }

  function getOpenCv() {
    if (state !== 'ready' || !readyCv) {
      throw new Error(
        lastError ||
          'OpenCV is not ready. Call ensureOpenCv() and wait for initialization.'
      );
    }
    return readyCv;
  }

  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      const existing = document.querySelector('script[data-lumatrace-opencv="1"]');
      if (existing) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.async = true;
      script.src = url;
      script.dataset.lumatraceOpencv = '1';
      script.onload = function () {
        resolve();
      };
      script.onerror = function () {
        reject(new Error('Failed to load OpenCV script: ' + url));
      };
      document.head.appendChild(script);
    });
  }

  function waitForRuntime(cvCandidate, timeoutMs) {
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        reject(
          new Error(
            'OpenCV initialization timed out after ' + timeoutMs + 'ms.'
          )
        );
      }, timeoutMs);

      function done(cv) {
        clearTimeout(timer);
        resolve(cv);
      }

      function fail(err) {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }

      try {
        if (!cvCandidate) {
          fail(new Error('window.cv is undefined after script load.'));
          return;
        }
        if (cvCandidate.Mat) {
          done(cvCandidate);
          return;
        }
        if (typeof cvCandidate.then === 'function') {
          cvCandidate.then(done, fail);
          return;
        }
        const prev = cvCandidate.onRuntimeInitialized;
        cvCandidate.onRuntimeInitialized = function () {
          try {
            if (typeof prev === 'function') prev();
          } catch (e) {
            // ignore previous callback errors
          }
          done(cvCandidate);
        };
      } catch (err) {
        fail(err);
      }
    });
  }

  /**
   * @param {{scriptUrl?:string, timeoutMs?:number}} [options]
   * @returns {Promise<object>} resolved OpenCV API (cv)
   */
  function ensureOpenCv(options) {
    if (readyCv) {
      return Promise.resolve(readyCv);
    }
    if (initPromise) {
      return initPromise;
    }

    const scriptUrl =
      (options && options.scriptUrl) ||
      (root.LumaTrace && root.LumaTrace.OPENCV_SCRIPT_URL) ||
      DEFAULT_SCRIPT_URL;
    const timeoutMs =
      (options && options.timeoutMs) || DEFAULT_TIMEOUT_MS;

    state = 'loading';
    lastError = null;

    initPromise = loadScript(scriptUrl)
      .then(function () {
        const candidate =
          typeof root.cv !== 'undefined'
            ? root.cv
            : typeof cv !== 'undefined'
              ? cv
              : null;
        return waitForRuntime(candidate, timeoutMs);
      })
      .then(function (cv) {
        readyCv = cv;
        state = 'ready';
        return cv;
      })
      .catch(function (err) {
        state = 'error';
        lastError = err && err.message ? err.message : String(err);
        initPromise = null;
        throw err;
      });

    return initPromise;
  }

  function resetOpenCvLoaderForTests() {
    initPromise = null;
    readyCv = null;
    lastError = null;
    state = 'idle';
  }

  return {
    OPENCV_SCRIPT_URL: DEFAULT_SCRIPT_URL,
    ensureOpenCv: ensureOpenCv,
    getOpenCv: getOpenCv,
    getOpenCvState: getOpenCvState,
    resetOpenCvLoaderForTests: resetOpenCvLoaderForTests,
  };
});
```

### Listing A.19 — OpenCV Mat and ImageFrame adapter

Source file: `core/adapters/opencv-adapter.js`

Purpose: The adapter converts an ImageFrame to a CV_8UC4 RGBA Mat and back. It detects grayscale content, extracts alpha, merges processed RGB with the original alpha, and deletes temporary OpenCV objects after use. The file states that Canvas pixels are RGBA and must not be treated as BGR.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — OpenCV Mat <-> ImageFrame adapter.
 * Canvas/ImageFrame pixels are RGBA. Do not treat them as BGR.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  function requireCv(cv) {
    if (!cv || typeof cv.Mat !== 'function') {
      throw new Error('OpenCV Mat API is unavailable.');
    }
    return cv;
  }

  function validateFrame(frame) {
    if (!frame || !frame.width || !frame.height) {
      throw new Error('Invalid ImageFrame: dimensions are required.');
    }
    if (frame.width < 1 || frame.height < 1) {
      throw new Error('Invalid ImageFrame: dimensions must be positive.');
    }
  }

  /**
   * @param {Uint8ClampedArray|Uint8Array} data
   * @returns {boolean}
   */
  function isGrayscaleRgbaData(data) {
    if (!data || data.length < 4) return false;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) return false;
    }
    return true;
  }

  /**
   * Safe delete for OpenCV objects.
   */
  function safeDelete(obj) {
    if (!obj) return;
    try {
      if (typeof obj.delete === 'function') obj.delete();
    } catch (err) {
      // ignore double-delete
    }
  }

  /**
   * Run a callback with automatic Mat/CLAHE cleanup.
   * @param {Function} fn (track) => result ; track(obj) registers for deletion
   */
  function withOpenCvResources(fn) {
    const resources = [];
    function track(obj) {
      if (obj) resources.push(obj);
      return obj;
    }
    try {
      return fn(track);
    } finally {
      for (let i = resources.length - 1; i >= 0; i--) {
        safeDelete(resources[i]);
      }
    }
  }

  /**
   * Copy ImageFrame pixels into a new CV_8UC4 RGBA Mat.
   * Does not mutate the source frame.
   * @returns {{ mat: object, width: number, height: number, grayscale: boolean }}
   * Caller owns mat and must delete it (or use withOpenCvResources).
   */
  function matFromFrame(cv, frame) {
    requireCv(cv);
    validateFrame(frame);
    const api = LT();
    const pixels = api.getFramePixels(frame);
    const expected = pixels.width * pixels.height * 4;
    if (!pixels.data || pixels.data.length !== expected) {
      throw new Error('Invalid ImageFrame: pixel buffer length mismatch.');
    }

    // Copy so OpenCV cannot mutate the frame buffer in place.
    const copy = new Uint8ClampedArray(pixels.data);
    const mat = new cv.Mat(pixels.height, pixels.width, cv.CV_8UC4);
    mat.data.set(copy);

    return {
      mat: mat,
      width: pixels.width,
      height: pixels.height,
      grayscale: isGrayscaleRgbaData(copy),
    };
  }

  /**
   * Copy a CV_8UC4 RGBA Mat into a new buffer ImageFrame.
   */
  function frameFromRgbaMat(cv, rgbaMat) {
    requireCv(cv);
    if (!rgbaMat || rgbaMat.empty && rgbaMat.empty()) {
      throw new Error('Cannot convert an empty Mat to ImageFrame.');
    }
    if (rgbaMat.type() !== cv.CV_8UC4) {
      throw new Error('Expected CV_8UC4 RGBA Mat for ImageFrame conversion.');
    }
    const width = rgbaMat.cols;
    const height = rgbaMat.rows;
    const data = new Uint8ClampedArray(rgbaMat.data);
    return LT().createFrameFromBuffer(width, height, data);
  }

  /**
   * Extract a cloned single-channel alpha Mat (CV_8UC1) from RGBA.
   */
  function extractAlphaMat(cv, rgbaMat, track) {
    const channels = track(new cv.MatVector());
    cv.split(rgbaMat, channels);
    const alpha = track(channels.get(3).clone());
    // channels.get(i) views are owned by MatVector; deleting vector frees them.
    return alpha;
  }

  /**
   * Combine RGB (CV_8UC3) with alpha (CV_8UC1) into RGBA (CV_8UC4).
   */
  function mergeRgbAndAlpha(cv, rgbMat, alphaMat, track) {
    const rgbChannels = track(new cv.MatVector());
    cv.split(rgbMat, rgbChannels);
    const rgbaChannels = track(new cv.MatVector());
    rgbaChannels.push_back(rgbChannels.get(0));
    rgbaChannels.push_back(rgbChannels.get(1));
    rgbaChannels.push_back(rgbChannels.get(2));
    rgbaChannels.push_back(alphaMat);
    const rgba = track(new cv.Mat());
    cv.merge(rgbaChannels, rgba);
    return rgba;
  }

  return {
    isGrayscaleRgbaData: isGrayscaleRgbaData,
    safeDelete: safeDelete,
    withOpenCvResources: withOpenCvResources,
    matFromFrame: matFromFrame,
    frameFromRgbaMat: frameFromRgbaMat,
    extractAlphaMat: extractAlphaMat,
    mergeRgbAndAlpha: mergeRgbAndAlpha,
  };
});
```

### Listing A.20 — Shared OpenCV colour-filter helper

Source file: `core/methods/opencv-filter-utils.js`

Purpose: Denoising methods share this helper. It requires a ready OpenCV runtime, optionally filters a grayscale frame on one channel, and restores the source alpha channel.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — shared helpers for OpenCV filters that process color/gray and restore alpha.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  function requireOpenCvReady(methodLabel) {
    const api = LT();
    if (!api.getOpenCvState || !api.getOpenCvState().ready) {
      throw new Error(
        'OpenCV is not ready. Call ensureOpenCv() before running ' +
          (methodLabel || 'this filter') +
          '.'
      );
    }
    return api.getOpenCv();
  }

  function validateOddKernel(name, value, allowed) {
    const n = Number(value);
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      return name + ' must be an odd integer.';
    }
    if (n % 2 === 0 || n <= 0) {
      return name + ' must be a positive odd integer.';
    }
    if (allowed && allowed.indexOf(n) === -1) {
      return name + ' must be one of: ' + allowed.join(', ') + '.';
    }
    return null;
  }

  function validateFiniteNumber(name, value, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      return name + ' must be a finite number.';
    }
    if (n < min || n > max) {
      return name + ' must be between ' + min + ' and ' + max + '.';
    }
    return null;
  }

  /**
   * Apply an OpenCV filter to RGB (or gray→RGB) while restoring the original alpha.
   * @param {object} frame ImageFrame
   * @param {string} methodLabel
   * @param {(cv:object, srcMat:object, track:Function) => object} filterFn
   *        Receives CV_8UC3 RGB or CV_8UC1 gray Mat; must return a Mat of same channel layout
   *        (tracked by caller via track inside filterFn as needed). Return CV_8UC3 preferred.
   * @param {{preferGray?:boolean}} [options]
   */
  function applyOpenCvColorFilter(frame, methodLabel, filterFn, options) {
    const api = LT();
    const cv = requireOpenCvReady(methodLabel);
    const preferGray = !!(options && options.preferGray);

    return api.withOpenCvResources(function (track) {
      const converted = api.matFromFrame(cv, frame);
      const rgba = track(converted.mat);
      const alpha = api.extractAlphaMat(cv, rgba, track);

      let filteredRgb;

      if (preferGray && converted.grayscale) {
        const gray = track(new cv.Mat());
        cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
        const filteredGray = filterFn(cv, gray, track);
        const rgb = track(new cv.Mat());
        cv.cvtColor(filteredGray, rgb, cv.COLOR_GRAY2RGB);
        filteredRgb = rgb;
      } else {
        const rgb = track(new cv.Mat());
        cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
        const filtered = filterFn(cv, rgb, track);
        if (filtered.channels() === 1) {
          const asRgb = track(new cv.Mat());
          cv.cvtColor(filtered, asRgb, cv.COLOR_GRAY2RGB);
          filteredRgb = asRgb;
        } else {
          filteredRgb = filtered;
        }
      }

      const outRgba = api.mergeRgbAndAlpha(cv, filteredRgb, alpha, track);
      return api.frameFromRgbaMat(cv, outRgba);
    });
  }

  function openCvMethodCompatible(imageInfo) {
    const api = LT();
    if (!imageInfo || !imageInfo.width || !imageInfo.height) {
      return { ok: false, reason: 'Image dimensions are required.' };
    }
    if (imageInfo.width < 1 || imageInfo.height < 1) {
      return { ok: false, reason: 'Image dimensions must be positive.' };
    }
    const state = api.getOpenCvState ? api.getOpenCvState() : null;
    if (state && state.state === 'error') {
      return { ok: false, reason: state.error || 'OpenCV failed to initialize.' };
    }
    return { ok: true };
  }

  return {
    requireOpenCvReady: requireOpenCvReady,
    validateOddKernel: validateOddKernel,
    validateFiniteNumber: validateFiniteNumber,
    applyOpenCvColorFilter: applyOpenCvColorFilter,
    openCvMethodCompatible: openCvMethodCompatible,
  };
});
```

### Listing A.21 — CLAHE implementation

Source file: `core/methods/clahe.js`

Purpose: CLAHE equalises luminance with a clip limit and a tile grid. Colour images are converted to Lab, the L channel is equalised, and the result is converted back to RGB. Alpha is restored. Parameters are clipLimit 1…40 and integer tileGridSize 2…16.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — CLAHE enhancement method (OpenCV.js).
 * Uses new cv.CLAHE(clipLimit, tileGridSize) for the verified TechStark 5.0.0 build.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  const CLAHE_PARAMETERS = Object.freeze({
    clipLimit: {
      type: 'number',
      min: 1,
      max: 40,
      default: 2,
      label: 'Clip limit',
      description:
        'Contrast limiting threshold. Higher values allow stronger local contrast; lower values reduce noise amplification.',
    },
    tileGridSize: {
      type: 'integer',
      min: 2,
      max: 16,
      default: 8,
      label: 'Tile grid size',
      description:
        'Image is divided into tileGridSize × tileGridSize tiles for local histogram equalization.',
    },
  });

  const CLAHE_DEFAULTS = Object.freeze({
    clipLimit: 2,
    tileGridSize: 8,
  });

  /**
   * Validate CLAHE parameters. Rejects NaN/Infinity/non-integers for grid size.
   */
  function validateClaheParams(input) {
    const src = Object.assign({}, CLAHE_DEFAULTS, input || {});
    const errors = [];

    const clip = Number(src.clipLimit);
    if (!Number.isFinite(clip)) {
      errors.push('clipLimit must be a finite number.');
    } else if (clip < CLAHE_PARAMETERS.clipLimit.min || clip > CLAHE_PARAMETERS.clipLimit.max) {
      errors.push(
        'clipLimit must be between ' +
          CLAHE_PARAMETERS.clipLimit.min +
          ' and ' +
          CLAHE_PARAMETERS.clipLimit.max +
          '.'
      );
    }

    const tileRaw = src.tileGridSize;
    const tile = Number(tileRaw);
    if (!Number.isFinite(tile)) {
      errors.push('tileGridSize must be a finite number.');
    } else if (!Number.isInteger(tile)) {
      errors.push('tileGridSize must be an integer.');
    } else if (tile < CLAHE_PARAMETERS.tileGridSize.min || tile > CLAHE_PARAMETERS.tileGridSize.max) {
      errors.push(
        'tileGridSize must be between ' +
          CLAHE_PARAMETERS.tileGridSize.min +
          ' and ' +
          CLAHE_PARAMETERS.tileGridSize.max +
          '.'
      );
    } else if (tile <= 0) {
      errors.push('tileGridSize must be positive.');
    }

    if (errors.length) {
      return { ok: false, errors: errors, params: null };
    }

    return {
      ok: true,
      errors: [],
      params: {
        clipLimit: clip,
        tileGridSize: tile,
      },
    };
  }

  /**
   * Create a CLAHE object using the API available in the loaded runtime.
   * Verified build: new cv.CLAHE(clipLimit, new cv.Size(n, n)).
   */
  function createClaheInstance(cv, clipLimit, tileGridSize) {
    const size = new cv.Size(tileGridSize, tileGridSize);
    if (typeof cv.createCLAHE === 'function') {
      return cv.createCLAHE(clipLimit, size);
    }
    if (typeof cv.CLAHE === 'function') {
      return new cv.CLAHE(clipLimit, size);
    }
    throw new Error('CLAHE is unavailable in the loaded OpenCV runtime.');
  }

  function requireOpenCvReady() {
    const api = LT();
    if (!api.getOpenCvState || !api.getOpenCvState().ready) {
      throw new Error(
        'OpenCV is not ready. Call ensureOpenCv() before running CLAHE.'
      );
    }
    return api.getOpenCv();
  }

  /**
   * Apply CLAHE to luminance. Color images use LAB; grayscale uses single channel.
   * @param {object} frame ImageFrame
   * @param {{clipLimit:number,tileGridSize:number}} params
   * @returns {object} new ImageFrame
   */
  function applyClaheToFrame(frame, params) {
    const api = LT();
    const cv = requireOpenCvReady();
    const validation = validateClaheParams(params);
    if (!validation.ok) {
      throw new Error(validation.errors.join(' '));
    }
    const p = validation.params;

    return api.withOpenCvResources(function (track) {
      const converted = api.matFromFrame(cv, frame);
      const rgba = track(converted.mat);
      const alpha = api.extractAlphaMat(cv, rgba, track);
      const clahe = track(createClaheInstance(cv, p.clipLimit, p.tileGridSize));

      let outRgba;

      if (converted.grayscale) {
        const gray = track(new cv.Mat());
        cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
        const enhanced = track(new cv.Mat());
        clahe.apply(gray, enhanced);
        const rgb = track(new cv.Mat());
        cv.cvtColor(enhanced, rgb, cv.COLOR_GRAY2RGB);
        outRgba = api.mergeRgbAndAlpha(cv, rgb, alpha, track);
      } else {
        const rgb = track(new cv.Mat());
        cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
        const lab = track(new cv.Mat());
        cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
        const labChannels = track(new cv.MatVector());
        cv.split(lab, labChannels);
        const lChannel = labChannels.get(0);
        const lEnhanced = track(new cv.Mat());
        clahe.apply(lChannel, lEnhanced);

        const mergedChannels = track(new cv.MatVector());
        mergedChannels.push_back(lEnhanced);
        mergedChannels.push_back(labChannels.get(1));
        mergedChannels.push_back(labChannels.get(2));
        const labOut = track(new cv.Mat());
        cv.merge(mergedChannels, labOut);

        const rgbOut = track(new cv.Mat());
        cv.cvtColor(labOut, rgbOut, cv.COLOR_Lab2RGB);
        outRgba = api.mergeRgbAndAlpha(cv, rgbOut, alpha, track);
      }

      // Copy out before tracked resources are deleted in finally.
      return api.frameFromRgbaMat(cv, outRgba);
    });
  }

  function registerClaheMethod(registry) {
    const api = LT();
    if (!registry) throw new Error('Registry is required to register CLAHE.');

    registry.register({
      id: 'clahe',
      name: 'CLAHE',
      description:
        'Contrast Limited Adaptive Histogram Equalization — local contrast enhancement with contrast limiting on the luminance channel.',
      category: 'contrast enhancement',
      workerCapable: false,
      parameters: CLAHE_PARAMETERS,
      defaults: CLAHE_DEFAULTS,
      validateParams(params) {
        return validateClaheParams(params);
      },
      isCompatible(imageInfo) {
        if (!imageInfo || !imageInfo.width || !imageInfo.height) {
          return { ok: false, reason: 'Image dimensions are required.' };
        }
        if (imageInfo.width < 2 || imageInfo.height < 2) {
          return { ok: false, reason: 'CLAHE requires at least a 2×2 image.' };
        }
        const state = api.getOpenCvState ? api.getOpenCvState() : null;
        if (state && state.state === 'error') {
          return { ok: false, reason: state.error || 'OpenCV failed to initialize.' };
        }
        return { ok: true };
      },
      process(frame, params) {
        return applyClaheToFrame(frame, params);
      },
    });

    return registry;
  }

  return {
    CLAHE_PARAMETERS: CLAHE_PARAMETERS,
    CLAHE_DEFAULTS: CLAHE_DEFAULTS,
    validateClaheParams: validateClaheParams,
    createClaheInstance: createClaheInstance,
    applyClaheToFrame: applyClaheToFrame,
    registerClaheMethod: registerClaheMethod,
  };
});
```

### Listing A.22 — Denoising group registration and Non-Local Means probe

Source file: `core/methods/denoising.js`

Purpose: This module registers Median Filter, Gaussian Blur, and Bilateral Filter. It also lists the method identifiers that require OpenCV, including Unsharp Mask. probeNlMeansSupport only reports whether OpenCV exposes Non-Local Means. It does not implement that algorithm, and Non-Local Means is not a production method.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — Denoising method group registration.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  /** Method IDs that require ensureOpenCv() before pipeline execution. */
  const OPENCV_METHOD_IDS = [
    'clahe',
    'median-blur',
    'gaussian-blur',
    'bilateral-filter',
    'unsharp-mask',
  ];

  function isOpenCvMethodId(methodId) {
    const api = LT();
    if (OPENCV_METHOD_IDS.indexOf(methodId) !== -1) return true;
    const extra = api.DEBLUR_OPENCV_IDS;
    if (extra && extra.indexOf(methodId) !== -1) return true;
    return false;
  }

  function registerDenoisingMethods(registry) {
    const api = LT();
    if (!registry) throw new Error('Registry is required to register denoising methods.');
    if (typeof api.registerMedianBlurMethod === 'function') {
      api.registerMedianBlurMethod(registry);
    }
    if (typeof api.registerGaussianBlurMethod === 'function') {
      api.registerGaussianBlurMethod(registry);
    }
    if (typeof api.registerBilateralFilterMethod === 'function') {
      api.registerBilateralFilterMethod(registry);
    }
    return registry;
  }

  /**
   * Probe Non-Local Means APIs on a loaded cv instance.
   * Does not implement a fallback algorithm.
   */
  function probeNlMeansSupport(cv) {
    return {
      fastNlMeansDenoising: typeof (cv && cv.fastNlMeansDenoising),
      fastNlMeansDenoisingColored: typeof (cv && cv.fastNlMeansDenoisingColored),
      available:
        typeof (cv && cv.fastNlMeansDenoising) === 'function' ||
        typeof (cv && cv.fastNlMeansDenoisingColored) === 'function',
    };
  }

  return {
    OPENCV_METHOD_IDS: OPENCV_METHOD_IDS,
    isOpenCvMethodId: isOpenCvMethodId,
    registerDenoisingMethods: registerDenoisingMethods,
    probeNlMeansSupport: probeNlMeansSupport,
  };
});
```

### Listing A.23 — Median Filter

Source file: `core/methods/median-blur.js`

Purpose: Median Filter applies cv.medianBlur with an odd kernel of 3, 5, or 7. It is intended for impulse noise and restores the source alpha channel.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — Median Filter denoising (cv.medianBlur).
 * Targets impulse / salt-and-pepper noise.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  const KERNEL_ALLOWED = [3, 5, 7];

  const MEDIAN_PARAMETERS = Object.freeze({
    kernelSize: {
      type: 'integer',
      min: 3,
      max: 7,
      default: 3,
      allowed: KERNEL_ALLOWED.slice(),
      label: 'Kernel size',
      description:
        'Odd median window size. Larger kernels remove more impulse noise but soften fine detail.',
    },
  });

  const MEDIAN_DEFAULTS = Object.freeze({
    kernelSize: 3,
  });

  function validateMedianParams(input) {
    const api = LT();
    const src = Object.assign({}, MEDIAN_DEFAULTS, input || {});
    const errors = [];
    const err = api.validateOddKernel
      ? api.validateOddKernel('kernelSize', src.kernelSize, KERNEL_ALLOWED)
      : null;
    if (err) errors.push(err);

    if (errors.length) {
      return { ok: false, errors: errors, params: null };
    }
    return {
      ok: true,
      errors: [],
      params: { kernelSize: Number(src.kernelSize) },
    };
  }

  function applyMedianBlurToFrame(frame, params) {
    const api = LT();
    const validation = validateMedianParams(params);
    if (!validation.ok) {
      throw new Error(validation.errors.join(' '));
    }
    const ksize = validation.params.kernelSize;

    return api.applyOpenCvColorFilter(
      frame,
      'Median Filter',
      function (cv, src, track) {
        if (typeof cv.medianBlur !== 'function') {
          throw new Error('cv.medianBlur is unavailable in the loaded OpenCV runtime.');
        }
        const dst = track(new cv.Mat());
        cv.medianBlur(src, dst, ksize);
        return dst;
      },
      { preferGray: true }
    );
  }

  function registerMedianBlurMethod(registry) {
    if (!registry) throw new Error('Registry is required to register Median Filter.');
    registry.register({
      id: 'median-blur',
      name: 'Median Filter',
      description:
        'Removes impulse (salt-and-pepper) noise with a median window. Softens fine texture at larger kernels.',
      category: 'denoising',
      workerCapable: false,
      parameters: MEDIAN_PARAMETERS,
      defaults: MEDIAN_DEFAULTS,
      validateParams: validateMedianParams,
      isCompatible: function (imageInfo) {
        return LT().openCvMethodCompatible(imageInfo);
      },
      process: function (frame, params) {
        return applyMedianBlurToFrame(frame, params);
      },
    });
    return registry;
  }

  return {
    MEDIAN_PARAMETERS: MEDIAN_PARAMETERS,
    MEDIAN_DEFAULTS: MEDIAN_DEFAULTS,
    validateMedianParams: validateMedianParams,
    applyMedianBlurToFrame: applyMedianBlurToFrame,
    registerMedianBlurMethod: registerMedianBlurMethod,
  };
});
```

### Listing A.24 — Gaussian Blur denoising

Source file: `core/methods/gaussian-blur.js`

Purpose: Gaussian Blur applies cv.GaussianBlur with kernel size 3, 5, or 7 and sigma 0…5. A sigma of 0 lets OpenCV derive sigma from the kernel. The method smooths grain and also softens detail.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — Gaussian Blur denoising (cv.GaussianBlur).
 * Smoothing-based noise reduction; does not preserve all fine detail.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  const KERNEL_ALLOWED = [3, 5, 7];

  const GAUSSIAN_PARAMETERS = Object.freeze({
    kernelSize: {
      type: 'integer',
      min: 3,
      max: 7,
      default: 3,
      allowed: KERNEL_ALLOWED.slice(),
      label: 'Kernel size',
      description: 'Odd Gaussian kernel size. Larger values smooth more aggressively.',
    },
    sigma: {
      type: 'number',
      min: 0,
      max: 5,
      default: 0.8,
      label: 'Sigma',
      description:
        'Gaussian standard deviation. Lower values retain more detail; higher values increase smoothing. 0 lets OpenCV derive sigma from the kernel size.',
    },
  });

  const GAUSSIAN_DEFAULTS = Object.freeze({
    kernelSize: 3,
    sigma: 0.8,
  });

  function validateGaussianParams(input) {
    const api = LT();
    const src = Object.assign({}, GAUSSIAN_DEFAULTS, input || {});
    const errors = [];

    const kErr = api.validateOddKernel
      ? api.validateOddKernel('kernelSize', src.kernelSize, KERNEL_ALLOWED)
      : null;
    if (kErr) errors.push(kErr);

    const sErr = api.validateFiniteNumber
      ? api.validateFiniteNumber(
          'sigma',
          src.sigma,
          GAUSSIAN_PARAMETERS.sigma.min,
          GAUSSIAN_PARAMETERS.sigma.max
        )
      : null;
    if (sErr) errors.push(sErr);

    if (errors.length) {
      return { ok: false, errors: errors, params: null };
    }
    return {
      ok: true,
      errors: [],
      params: {
        kernelSize: Number(src.kernelSize),
        sigma: Number(src.sigma),
      },
    };
  }

  function applyGaussianBlurToFrame(frame, params) {
    const api = LT();
    const validation = validateGaussianParams(params);
    if (!validation.ok) {
      throw new Error(validation.errors.join(' '));
    }
    const ksize = validation.params.kernelSize;
    const sigma = validation.params.sigma;

    return api.applyOpenCvColorFilter(
      frame,
      'Gaussian Blur',
      function (cv, src, track) {
        if (typeof cv.GaussianBlur !== 'function') {
          throw new Error('cv.GaussianBlur is unavailable in the loaded OpenCV runtime.');
        }
        const dst = track(new cv.Mat());
        const size = new cv.Size(ksize, ksize);
        // sigmaY = 0 → same as sigmaX; border default.
        cv.GaussianBlur(src, dst, size, sigma, 0, cv.BORDER_DEFAULT);
        return dst;
      },
      { preferGray: true }
    );
  }

  function registerGaussianBlurMethod(registry) {
    if (!registry) throw new Error('Registry is required to register Gaussian Blur.');
    registry.register({
      id: 'gaussian-blur',
      name: 'Gaussian Blur',
      description:
        'Smoothing-based noise reduction using a Gaussian kernel. Reduces grainy noise but softens fine detail.',
      category: 'denoising',
      workerCapable: false,
      parameters: GAUSSIAN_PARAMETERS,
      defaults: GAUSSIAN_DEFAULTS,
      validateParams: validateGaussianParams,
      isCompatible: function (imageInfo) {
        return LT().openCvMethodCompatible(imageInfo);
      },
      process: function (frame, params) {
        return applyGaussianBlurToFrame(frame, params);
      },
    });
    return registry;
  }

  return {
    GAUSSIAN_PARAMETERS: GAUSSIAN_PARAMETERS,
    GAUSSIAN_DEFAULTS: GAUSSIAN_DEFAULTS,
    validateGaussianParams: validateGaussianParams,
    applyGaussianBlurToFrame: applyGaussianBlurToFrame,
    registerGaussianBlurMethod: registerGaussianBlurMethod,
  };
});
```

### Listing A.25 — Bilateral Filter

Source file: `core/methods/bilateral-filter.js`

Purpose: Bilateral Filter applies cv.bilateralFilter with diameter 1…15, sigmaColor 1…150, and sigmaSpace 1…150. It is an edge-aware denoiser. The destination Mat is separate from the source Mat.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — Bilateral Filter denoising (cv.bilateralFilter).
 * Reduces noise while preserving edges better than ordinary Gaussian smoothing.
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function LT() {
    return root.LumaTrace || {};
  }

  const BILATERAL_PARAMETERS = Object.freeze({
    diameter: {
      type: 'integer',
      min: 1,
      max: 15,
      default: 5,
      label: 'Diameter (d)',
      description:
        'Pixel neighborhood diameter. Larger values smooth more but cost more CPU. Values ≤0 derive diameter from sigmaSpace.',
    },
    sigmaColor: {
      type: 'number',
      min: 1,
      max: 150,
      default: 50,
      label: 'Color sigma',
      description:
        'Filter sigma in the color space. Larger values mix more dissimilar colors together.',
    },
    sigmaSpace: {
      type: 'number',
      min: 1,
      max: 150,
      default: 50,
      label: 'Space sigma',
      description:
        'Filter sigma in coordinate space. Larger values mean farther pixels influence each other when colors are close.',
    },
  });

  const BILATERAL_DEFAULTS = Object.freeze({
    diameter: 5,
    sigmaColor: 50,
    sigmaSpace: 50,
  });

  function validateBilateralParams(input) {
    const api = LT();
    const src = Object.assign({}, BILATERAL_DEFAULTS, input || {});
    const errors = [];

    const dRaw = Number(src.diameter);
    if (!Number.isFinite(dRaw) || !Number.isInteger(dRaw)) {
      errors.push('diameter must be an integer.');
    } else if (
      dRaw < BILATERAL_PARAMETERS.diameter.min ||
      dRaw > BILATERAL_PARAMETERS.diameter.max
    ) {
      errors.push(
        'diameter must be between ' +
          BILATERAL_PARAMETERS.diameter.min +
          ' and ' +
          BILATERAL_PARAMETERS.diameter.max +
          '.'
      );
    } else if (dRaw <= 0) {
      errors.push('diameter must be positive.');
    }

    const cErr = api.validateFiniteNumber
      ? api.validateFiniteNumber(
          'sigmaColor',
          src.sigmaColor,
          BILATERAL_PARAMETERS.sigmaColor.min,
          BILATERAL_PARAMETERS.sigmaColor.max
        )
      : null;
    if (cErr) errors.push(cErr);

    const sErr = api.validateFiniteNumber
      ? api.validateFiniteNumber(
          'sigmaSpace',
          src.sigmaSpace,
          BILATERAL_PARAMETERS.sigmaSpace.min,
          BILATERAL_PARAMETERS.sigmaSpace.max
        )
      : null;
    if (sErr) errors.push(sErr);

    if (errors.length) {
      return { ok: false, errors: errors, params: null };
    }
    return {
      ok: true,
      errors: [],
      params: {
        diameter: dRaw,
        sigmaColor: Number(src.sigmaColor),
        sigmaSpace: Number(src.sigmaSpace),
      },
    };
  }

  function applyBilateralFilterToFrame(frame, params) {
    const api = LT();
    const validation = validateBilateralParams(params);
    if (!validation.ok) {
      throw new Error(validation.errors.join(' '));
    }
    const p = validation.params;

    return api.applyOpenCvColorFilter(
      frame,
      'Bilateral Filter',
      function (cv, src, track) {
        if (typeof cv.bilateralFilter !== 'function') {
          throw new Error('cv.bilateralFilter is unavailable in the loaded OpenCV runtime.');
        }
        // bilateralFilter requires dst ≠ src.
        const dst = track(new cv.Mat());
        cv.bilateralFilter(src, dst, p.diameter, p.sigmaColor, p.sigmaSpace, cv.BORDER_DEFAULT);
        return dst;
      },
      { preferGray: true }
    );
  }

  function registerBilateralFilterMethod(registry) {
    if (!registry) throw new Error('Registry is required to register Bilateral Filter.');
    registry.register({
      id: 'bilateral-filter',
      name: 'Bilateral Filter',
      description:
        'Edge-aware denoising. Reduces noise while preserving edges better than ordinary Gaussian smoothing.',
      category: 'denoising',
      workerCapable: false,
      parameters: BILATERAL_PARAMETERS,
      defaults: BILATERAL_DEFAULTS,
      validateParams: validateBilateralParams,
      isCompatible: function (imageInfo) {
        return LT().openCvMethodCompatible(imageInfo);
      },
      process: function (frame, params) {
        return applyBilateralFilterToFrame(frame, params);
      },
    });
    return registry;
  }

  return {
    BILATERAL_PARAMETERS: BILATERAL_PARAMETERS,
    BILATERAL_DEFAULTS: BILATERAL_DEFAULTS,
    validateBilateralParams: validateBilateralParams,
    applyBilateralFilterToFrame: applyBilateralFilterToFrame,
    registerBilateralFilterMethod: registerBilateralFilterMethod,
  };
});
```

## A.8. AI processing and ONNX Runtime

Two neural methods are registered in the production engine.

- **AI Upscale ×4** (`ai-upscale-x4`) uses Real-ESRGAN `realesr-general-x4v3`. The output width and height are exactly four times the input. Inference runs in the Super-Resolution Worker. Production tiling uses 256-pixel cores and a 32-pixel halo. Input limits are 2048 pixels per side and 1,048,576 pixels.
- **AI Deblurring** (`ai-deblur-nafnet-gopro-w32`) uses NAFNet-GoPro-width32. The output keeps the source width and height. Inference runs in a separate NAFNet Worker. There is no tiling and no automatic resize. Input limits are 1024 pixels per side and 1,048,576 pixels. Quality gates run on the raw tensor before the result is published.

Both methods are asynchronous, source-only, and excluded from Auto and Balanced. Neither method falls back to main-thread inference. Model bytes are checked by SHA-256 before a session is created. ONNX Runtime Web 1.31.1 is loaded from the local `vendor/onnxruntime/` directory with the WASM execution provider and one thread.

Some adapter file headers still say that the module is not connected to the UI. That comment describes an earlier stage. The current UI reaches these adapters through the registered methods and the dedicated Workers.

The ONNX Runtime adapter still rejects a single inference tensor whose side exceeds 512 pixels, and the untiled super-resolution adapter still contains a 512×512 hard pixel cap. The production Worker uses the tiled path. With a 256-pixel core and a 32-pixel halo, each inference region remains within the 512-pixel side limit, while the method and tiling modules enforce the 1 MP / 2048-pixel limits of AI Upscale ×4.


### Listing A.26 — ONNX Runtime session for Real-ESRGAN

Source file: `core/adapters/onnx-runtime-adapter.js`

Purpose: This adapter pins the Real-ESRGAN model identity, SHA-256 digest, and local ONNX Runtime paths. It loads the WASM runtime once, verifies the model hash, and runs one ×4 inference. The Worker imports this module; the UI script list does not load it directly. The 512-pixel side check applies to one inference tensor.

Excerpt, original lines 1–37. This is not the complete file.

```javascript
1|/**
2| * LumaTrace — ONNX Runtime Web adapter for Real-ESRGAN general-x4v3 (Stage 4.2A).
3| * Infrastructure only: not registered in the enhancement engine and not loaded by the UI.
4| * One runtime import and one verified session per process; never reloads a ready model.
5| */
6|(function (root, factory) {
7|  const api = factory(root);
8|  root.LumaTrace = root.LumaTrace || {};
9|  Object.assign(root.LumaTrace, api);
10|  if (typeof module === 'object' && module.exports) {
11|    module.exports = api;
12|  }
13|})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
14|  'use strict';
15|
16|  const SR_MODEL = Object.freeze({
17|    id: 'realesr-general-x4v3',
18|    url: '/vendor/models/realesr-general-x4v3/realesr-general-x4v3.onnx',
19|    sha256: '1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112',
20|    byteLength: 4866417,
21|    inputName: 'input',
22|    outputName: 'output',
23|    scale: 4,
24|    channels: 3,
25|  });
26|
27|  const ORT_RUNTIME = Object.freeze({
28|    version: '1.31.1',
29|    moduleUrl: '/vendor/onnxruntime/ort.wasm.min.mjs',
30|    wasmPaths: '/vendor/onnxruntime/',
31|  });
32|
33|  const DEFAULT_RUNTIME_TIMEOUT_MS = 30000;
34|  const DEFAULT_SESSION_TIMEOUT_MS = 60000;
35|  const DEFAULT_INFERENCE_TIMEOUT_MS = 120000;
36|  // Keeps synthetic/verification inputs bounded until tiling exists (Stage 4.2B+).
37|  const MAX_INPUT_SIDE = 512;
```

Excerpt, original lines 99–133. This is not the complete file.

```javascript
99|  function ensureOrtRuntime(options) {
100|    if (ort) return Promise.resolve(ort);
101|    if (runtimePromise) return runtimePromise;
102|
103|    const opts = options || {};
104|    const moduleUrl = opts.moduleUrl || ORT_RUNTIME.moduleUrl;
105|    const importer =
106|      opts.importer ||
107|      function (url) {
108|        return import(url);
109|      };
110|    const timeoutMs = opts.timeoutMs || DEFAULT_RUNTIME_TIMEOUT_MS;
111|
112|    state = 'loading-runtime';
113|    lastError = null;
114|    runtimePromise = withTimeout(importer(moduleUrl), timeoutMs, 'ONNX Runtime import')
115|      .then(function (mod) {
116|        const api = mod && (mod.InferenceSession ? mod : mod.default);
117|        if (!api || !api.InferenceSession || !api.Tensor || !api.env) {
118|          throw new Error('ONNX Runtime module does not expose InferenceSession/Tensor/env.');
119|        }
120|        api.env.wasm.wasmPaths = opts.wasmPaths || ORT_RUNTIME.wasmPaths;
121|        api.env.wasm.numThreads = opts.numThreads || 1;
122|        api.env.wasm.proxy = false;
123|        ort = api;
124|        return api;
125|      })
126|      .catch(function (err) {
127|        state = 'error';
128|        lastError = err.message;
129|        runtimePromise = null;
130|        throw err;
131|      });
132|    return runtimePromise;
133|  }
```

Excerpt, original lines 174–224. This is not the complete file.

```javascript
174|  function ensureSuperResolutionSession(options) {
175|    if (session) return Promise.resolve(session);
176|    if (sessionPromise) return sessionPromise;
177|
178|    const opts = options || {};
179|    const timeoutMs = opts.timeoutMs || DEFAULT_SESSION_TIMEOUT_MS;
180|    const expected = (opts.expectedSha256 || SR_MODEL.sha256).toLowerCase();
181|    const providers = opts.executionProviders || ['wasm'];
182|
183|    const load = async function () {
184|      const api = await ensureOrtRuntime(opts.runtime);
185|      state = 'loading-model';
186|      let bytes = opts.modelBytes;
187|      if (!bytes) {
188|        const url = opts.modelUrl || SR_MODEL.url;
189|        const fetchModel =
190|          opts.fetchModel ||
191|          async function (u) {
192|            const res = await fetch(u);
193|            if (!res.ok) throw new Error('Model request failed: HTTP ' + res.status + ' for ' + u);
194|            return res.arrayBuffer();
195|          };
196|        bytes = new Uint8Array(await fetchModel(url));
197|      }
198|      if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
199|        throw new Error('Model bytes are empty or not a Uint8Array.');
200|      }
201|      const actual = await sha256Hex(bytes);
202|      if (actual !== expected) {
203|        const err = new Error('Model SHA-256 mismatch: expected ' + expected + ', got ' + actual);
204|        err.code = 'SR_MODEL_HASH_MISMATCH';
205|        throw err;
206|      }
207|      const started = now();
208|      const created = await api.InferenceSession.create(bytes, {
209|        executionProviders: providers,
210|        graphOptimizationLevel: 'all',
211|      });
212|      const info = inspectSession(created);
213|      assertModelContract(info);
214|      info.sha256 = actual;
215|      info.byteLength = bytes.byteLength;
216|      info.executionProviders = providers.slice();
217|      info.sessionCreateMs = now() - started;
218|      return { created: created, info: info };
219|    };
220|
221|    sessionPromise = withTimeout(load(), timeoutMs, 'Super-resolution model load')
222|      .then(function (result) {
223|        session = result.created;
224|        sessionInfo = result.info;
```

Excerpt, original lines 248–276. This is not the complete file.

```javascript
248|    }
249|    if (!Array.isArray(dims) || dims.length !== 4) {
250|      throw new RangeError('Super-resolution input must have rank 4 [1,3,H,W].');
251|    }
252|    const n = dims[0];
253|    const c = dims[1];
254|    const h = dims[2];
255|    const w = dims[3];
256|    if (n !== 1) throw new RangeError('Batch size must be 1, got ' + n + '.');
257|    if (c !== SR_MODEL.channels) throw new RangeError('Expected 3 channels (RGB), got ' + c + '.');
258|    if (!Number.isInteger(h) || !Number.isInteger(w) || h < 1 || w < 1) {
259|      throw new RangeError('Height and width must be positive integers.');
260|    }
261|    if (h > MAX_INPUT_SIDE || w > MAX_INPUT_SIDE) {
262|      throw new RangeError(
263|        'Input ' + w + 'x' + h + ' exceeds ' + MAX_INPUT_SIDE + 'px per side; tiling is not implemented yet.'
264|      );
265|    }
266|    if (data.length !== c * h * w) {
267|      throw new RangeError('Data length ' + data.length + ' does not match dims (' + c * h * w + ').');
268|    }
269|    for (let i = 0; i < data.length; i += 1) {
270|      const v = data[i];
271|      if (!(v >= 0 && v <= 1)) {
272|        throw new RangeError('Input values must be finite and within [0, 1]; index ' + i + ' is ' + v + '.');
273|      }
274|    }
275|    return { height: h, width: w };
276|  }
```

Excerpt, original lines 283–321. This is not the complete file.

```javascript
283|  async function runSuperResolution(data, dims, options) {
284|    const opts = options || {};
285|    const timeoutMs = opts.timeoutMs || DEFAULT_INFERENCE_TIMEOUT_MS;
286|    const size = validateSuperResolutionInput(data, dims);
287|    if (!session || !ort) {
288|      throw new Error('Super-resolution session is not ready. Call ensureSuperResolutionSession() first.');
289|    }
290|    const feeds = {};
291|    const inputTensor = new ort.Tensor('float32', data, dims.slice());
292|    feeds[SR_MODEL.inputName] = inputTensor;
293|    let results = null;
294|    let keep = null;
295|    try {
296|      const started = now();
297|      results = await withTimeout(session.run(feeds), timeoutMs, 'Super-resolution inference');
298|      const elapsedMs = now() - started;
299|      if (elapsedMs > timeoutMs) {
300|        throw timeoutError('Super-resolution inference', timeoutMs);
301|      }
302|      const out = results[SR_MODEL.outputName];
303|      if (!out) throw invalidOutput('Model produced no "' + SR_MODEL.outputName + '" tensor.');
304|      const expectedDims = [1, SR_MODEL.channels, size.height * SR_MODEL.scale, size.width * SR_MODEL.scale];
305|      const outDims = Array.from(out.dims || []);
306|      if (outDims.join(',') !== expectedDims.join(',')) {
307|        throw invalidOutput('Unexpected output dims ' + JSON.stringify(outDims) + ', expected ' + JSON.stringify(expectedDims));
308|      }
309|      if (out.type !== 'float32') throw invalidOutput('Unexpected output type: ' + out.type);
310|      keep = out;
311|      return {
312|        data: out.data,
313|        dims: outDims,
314|        height: expectedDims[2],
315|        width: expectedDims[3],
316|        elapsedMs: elapsedMs,
317|        outputName: SR_MODEL.outputName,
318|        dispose: function () {
319|          disposeTensor(out);
320|        },
321|      };
```

### Listing A.27 — Production super-resolution tiling plan

Source file: `core/adapters/super-resolution-tiling.js`

Purpose: The tiling module partitions the input into non-overlapping cores, adds a halo for inference, and writes only the ×4 core into the output. Default production values are tile size 256 and overlap 32. The module limits are 1,048,576 input pixels and 2048 pixels per side.

Excerpt, original lines 1–38. This is not the complete file.

```javascript
1|/**
2| * LumaTrace — tiled Real-ESRGAN general-x4v3 inference (Stage 4.2D).
3| * Not registered in the engine and not connected to the UI; used by the SR worker host.
4| *
5| * Tiling convention
6| *   tileSize — edge of the *core* tile in input pixels. Cores partition the image exactly
7| *              (no overlap, no gaps); edge cores may be smaller.
8| *   overlap  — halo (padding) added on EACH side of a core, clamped at image borders.
9| *              Neighbouring inference regions therefore share 2 × overlap input pixels.
10| *   Each core is inferred together with its halo; only the core ×4 is written to the output.
11| *   An image no larger than one tile is a single tile with no halo (identical to untiled).
12| *
13| * Pre/postprocessing, alpha handling and the ONNX session are the verified ones from
14| * super-resolution-adapter.js / onnx-runtime-adapter.js; nothing is re-implemented here.
15| */
16|(function (root, factory) {
17|  const api = factory(root);
18|  root.LumaTrace = root.LumaTrace || {};
19|  Object.assign(root.LumaTrace, api);
20|  if (typeof module === 'object' && module.exports) {
21|    module.exports = api;
22|  }
23|})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
24|  'use strict';
25|
26|  const SCALE = 4;
27|  const DEFAULT_TILE_SIZE = 256;
28|  // Smallest halo meeting the seam target (max |Δ| ≤ 1, seam-band MAE ≤ 0.05) in
29|  // docs/research/SR_TILING_EXPERIMENTS.md. 48 px measured byte-identical at +11% compute.
30|  const DEFAULT_OVERLAP = 32;
31|  const MIN_TILE_SIZE = 32;
32|  const MAX_TILE_SIZE = 256;
33|  const MAX_OVERLAP = 96;
34|  // Output RGBA budget of 64 MiB (input ≤ 1 MP → output ≤ 16 MP) bounds the largest buffers.
35|  const MAX_INPUT_PIXELS = 1024 * 1024;
36|  const MAX_INPUT_SIDE = 2048;
37|  const DEFAULT_MAX_ESTIMATED_BYTES = 384 * 1024 * 1024;
38|  const DEFAULT_TILE_TIMEOUT_MS = 120000;
```

Excerpt, original lines 86–133. This is not the complete file.

```javascript
86|  function planTiles(width, height, tileSize, overlap) {
87|    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
88|      throw tilingError('Image width and height must be positive integers.', 'INVALID_INPUT');
89|    }
90|    validateTilingOptions(tileSize, overlap);
91|    const cols = Math.ceil(width / tileSize);
92|    const rows = Math.ceil(height / tileSize);
93|    const tiles = [];
94|    let inferencePixels = 0;
95|    let maxTileWidth = 0;
96|    let maxTileHeight = 0;
97|    let maxTilePixels = 0;
98|    for (let r = 0; r < rows; r += 1) {
99|      for (let c = 0; c < cols; c += 1) {
100|        const cx = c * tileSize;
101|        const cy = r * tileSize;
102|        const cw = Math.min(tileSize, width - cx);
103|        const ch = Math.min(tileSize, height - cy);
104|        const ix = Math.max(0, cx - overlap);
105|        const iy = Math.max(0, cy - overlap);
106|        const iw = Math.min(width, cx + cw + overlap) - ix;
107|        const ih = Math.min(height, cy + ch + overlap) - iy;
108|        tiles.push({
109|          index: tiles.length,
110|          row: r,
111|          col: c,
112|          core: { x: cx, y: cy, w: cw, h: ch },
113|          input: { x: ix, y: iy, w: iw, h: ih },
114|          crop: { x: cx - ix, y: cy - iy, w: cw, h: ch },
115|        });
116|        inferencePixels += iw * ih;
117|        maxTileWidth = Math.max(maxTileWidth, iw);
118|        maxTileHeight = Math.max(maxTileHeight, ih);
119|        maxTilePixels = Math.max(maxTilePixels, iw * ih);
120|      }
121|    }
122|    return {
123|      tileSize: tileSize,
124|      overlap: overlap,
125|      cols: cols,
126|      rows: rows,
127|      tiles: tiles,
128|      inferencePixels: inferencePixels,
129|      maxTileWidth: maxTileWidth,
130|      maxTileHeight: maxTileHeight,
131|      maxTilePixels: maxTilePixels,
132|    };
133|  }
```

Excerpt, original lines 180–195. This is not the complete file.

```javascript
180|  function enforceTiledLimits(width, height, opts, memory) {
181|    if (width > MAX_INPUT_SIDE || height > MAX_INPUT_SIDE) {
182|      throw tilingError('Input ' + width + 'x' + height + ' exceeds ' + MAX_INPUT_SIDE + 'px per side.', 'INPUT_TOO_LARGE');
183|    }
184|    const maxPixels = Math.min(opts.maxInputPixels || MAX_INPUT_PIXELS, MAX_INPUT_PIXELS);
185|    if (width * height > maxPixels) {
186|      throw tilingError('Input ' + width + 'x' + height + ' exceeds the ' + maxPixels + ' pixel limit.', 'INPUT_TOO_LARGE');
187|    }
188|    const maxBytes = Math.min(opts.maxEstimatedBytes || DEFAULT_MAX_ESTIMATED_BYTES, DEFAULT_MAX_ESTIMATED_BYTES);
189|    if (memory.totalBytes > maxBytes) {
190|      throw tilingError(
191|        'Estimated working set ' + Math.round(memory.totalBytes / 1048576) + ' MiB exceeds ' + Math.round(maxBytes / 1048576) + ' MiB.',
192|        'INPUT_TOO_LARGE'
193|      );
194|    }
195|  }
```

Excerpt, original lines 366–378. This is not the complete file.

```javascript
366|  return {
367|    SR_TILE_SIZE: DEFAULT_TILE_SIZE,
368|    SR_TILE_OVERLAP: DEFAULT_OVERLAP,
369|    SR_TILED_MAX_INPUT_PIXELS: MAX_INPUT_PIXELS,
370|    SR_TILED_MAX_INPUT_SIDE: MAX_INPUT_SIDE,
371|    SR_TILED_MAX_ESTIMATED_BYTES: DEFAULT_MAX_ESTIMATED_BYTES,
372|    SR_TILE_SIZE_RANGE: [MIN_TILE_SIZE, MAX_TILE_SIZE],
373|    SR_TILE_MAX_OVERLAP: MAX_OVERLAP,
374|    planSuperResolutionTiles: planTiles,
375|    computeSuperResolutionTileCoverage: computeTileCoverage,
376|    estimateTiledSuperResolutionMemory: estimateTiledMemory,
377|    upscaleImageFrameX4Tiled: upscaleImageFrameX4Tiled,
378|  };
```

### Listing A.28 — AI Upscale ×4 method registration

Source file: `core/methods/super-resolution.js`

Purpose: This module registers ai-upscale-x4. The method accepts only scale 4, rejects inputs above the side and pixel limits, and sends the frame to the Super-Resolution Worker. After inference it checks that the output is exactly four times the source width and height.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — AI Upscale ×4 (Real-ESRGAN general-x4v3) as a registered enhancement method.
 *
 * Runs only through the Super-Resolution Worker client (core/workers/super-resolution-client.js):
 * no inference on the calling thread, one worker and one ONNX session per provider, verified
 * tiling (256 px tiles, 32 px halo) applied by the worker. process() returns a Promise, so the
 * pipeline/engine return Promise<ProcessingResult> for plans containing this method.
 *
 * Pipeline context fields used:
 *   onProgress(event)   { methodId, stepIndex, requestId, stage, totalTiles, completedTiles, currentTile, percent }
 *   signal              AbortSignal — cooperative cancel between tiles (worker terminated after grace)
 *   superResolution     { timeoutMs?, inferenceTimeoutMs? } — request and per-tile time budgets
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const METHOD_ID = 'ai-upscale-x4';
  const SCALE = 4;
  // Must match the worker host / tiling limits (asserted in tests/run-tests.mjs).
  const LIMITS = Object.freeze({ maxInputSide: 2048, maxInputPixels: 1024 * 1024 });
  const CONTEXT_OPTION_KEYS = ['timeoutMs', 'inferenceTimeoutMs'];
  const PROGRESS_FIELDS = ['stage', 'totalTiles', 'completedTiles', 'currentTile', 'percent'];

  function LT() {
    return root.LumaTrace || {};
  }

  function now() {
    return root.performance && root.performance.now ? root.performance.now() : Date.now();
  }

  function srError(code, message, extra) {
    const err = new Error(message);
    err.code = code;
    if (extra) Object.assign(err, extra);
    return err;
  }

  /**
   * Owns (or wraps) the single worker client used by AI Upscale.
   * @param {{client?:object, createClient?:()=>object, clientOptions?:object}} [options]
   *   client        — externally owned client (never disposed by the provider)
   *   createClient  — factory for a provider-owned client
   */
  function createSuperResolutionProvider(options) {
    const opts = options || {};
    let owned = null;

    function getClient() {
      if (opts.client) return opts.client;
      if (owned && !owned.getState().disposed) return owned;
      if (typeof opts.createClient === 'function') {
        owned = opts.createClient();
      } else if (typeof LT().createSuperResolutionWorkerClient === 'function' && typeof root.Worker === 'function') {
        owned = LT().createSuperResolutionWorkerClient(opts.clientOptions);
      } else {
        throw srError('WORKER_UNAVAILABLE', 'AI Upscale requires Web Worker support and super-resolution-client.js; it never runs on the main thread.');
      }
      return owned;
    }

    return {
      getClient: getClient,
      /** Terminates a provider-owned worker; the next request lazily creates a new one. */
      dispose: function () {
        if (owned) owned.dispose();
        owned = null;
      },
      getState: function () {
        const c = opts.client || owned;
        return c ? c.getState() : null;
      },
    };
  }

  let sharedProvider = null;
  function getSharedSuperResolutionProvider() {
    if (!sharedProvider) sharedProvider = createSuperResolutionProvider();
    return sharedProvider;
  }

  function validateAiUpscaleParams(input) {
    const src = input || {};
    const errors = [];
    for (const key of Object.keys(src)) {
      if (key !== 'scale') errors.push('Unknown parameter "' + key + '" for AI Upscale ×4.');
    }
    const scale = src.scale == null ? SCALE : Number(src.scale);
    if (scale !== SCALE) errors.push('AI Upscale ×4 only supports scale 4.');
    return errors.length ? { ok: false, errors: errors, params: null } : { ok: true, errors: [], params: { scale: SCALE } };
  }

  function checkFrame(frame) {
    const w = frame && frame.width;
    const h = frame && frame.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
      throw srError('INVALID_INPUT', 'AI Upscale requires an image with positive integer dimensions.');
    }
    if (w > LIMITS.maxInputSide || h > LIMITS.maxInputSide) {
      throw srError('INPUT_TOO_LARGE', 'Image ' + w + 'x' + h + ' exceeds ' + LIMITS.maxInputSide + ' px per side for AI Upscale ×4.');
    }
    if (w * h > LIMITS.maxInputPixels) {
      throw srError('INPUT_TOO_LARGE', 'Image ' + w + 'x' + h + ' exceeds the ' + LIMITS.maxInputPixels + ' pixel limit for AI Upscale ×4.');
    }
  }

  function buildMeta(workerMeta, frame, requestId, startedAt) {
    const m = workerMeta || {};
    const t = m.tiling || {};
    const meta = {
      methodId: METHOD_ID,
      requestId: requestId,
      modelId: m.modelId || null,
      modelSha256: m.modelSha256 || null,
      executionProvider: m.executionProvider || null,
      scale: SCALE,
      original: { width: frame.width, height: frame.height },
      output: m.output || null,
      durationMs: now() - startedAt,
      workerDurationMs: m.durationMs,
      tileCount: t.totalTiles,
      tileSize: t.tileSize,
      overlap: t.overlap,
      tiling: m.tiling || null,
      timings: m.timings || null,
      alpha: m.alpha,
      grayscale: m.grayscale,
      worker: m.worker || null,
    };
    if (m.failedStage) meta.failedStage = m.failedStage;
    return meta;
  }

  async function processAiUpscale(provider, frame, context) {
    const ctx = context || {};
    const startedAt = now();
    const report = typeof ctx.setStepMeta === 'function' ? ctx.setStepMeta : function () {};
    checkFrame(frame);
    if (ctx.signal && ctx.signal.aborted) throw srError('CANCELLED', 'AI Upscale was cancelled before it started.');

    const extra = ctx.superResolution || {};
    for (const key of Object.keys(extra)) {
      if (CONTEXT_OPTION_KEYS.indexOf(key) === -1) throw srError('INVALID_PARAMS', 'Unknown superResolution option "' + key + '".');
    }
    const client = provider.getClient();
    let task = null;
    const onProgress = typeof ctx.onProgress === 'function' ? ctx.onProgress : null;
    const emit = function (fields) {
      if (!onProgress) return;
      try {
        onProgress(Object.assign({ methodId: METHOD_ID, stepIndex: ctx.stepIndex || 0, requestId: task && task.requestId }, fields));
      } catch (e) {
        // progress listeners must not affect processing
      }
    };

    // The input is never transferred: the client makes the single RGBA copy sent to the worker,
    // so the caller's frame stays intact (the pipeline does not clone for preservesInput methods).
    task = client.upscale(frame, {
      signal: ctx.signal,
      transferInput: false,
      timeoutMs: extra.timeoutMs,
      inferenceTimeoutMs: extra.inferenceTimeoutMs,
      onProgress: function (p) {
        const fields = { requestId: p.requestId };
        for (const key of PROGRESS_FIELDS) if (p[key] !== undefined) fields[key] = p[key];
        emit(fields);
      },
    });

    let result;
    try {
      result = await task.promise;
    } catch (err) {
      const meta = { methodId: METHOD_ID, requestId: task.requestId, durationMs: now() - startedAt };
      if (err && err.causeCode) meta.causeCode = err.causeCode;
      report(meta);
      throw srError((err && err.code) || 'SR_FAILED', (err && err.message) || String(err));
    }

    const meta = buildMeta(result && result.meta, frame, task.requestId, startedAt);
    if (!result || !result.ok) {
      const first = (result && result.errors && result.errors[0]) || {};
      report(meta);
      throw srError(first.code || 'SR_FAILED', first.message || 'AI Upscale failed.');
    }
    const image = result.image;
    if (!image || image.width !== frame.width * SCALE || image.height !== frame.height * SCALE) {
      report(meta);
      throw srError('SR_INVALID_OUTPUT', 'AI Upscale output is not exactly ×4.');
    }
    meta.output = { width: image.width, height: image.height };
    report(meta);
    emit({ stage: 'complete', totalTiles: meta.tileCount, completedTiles: meta.tileCount, percent: 100 });
    return image;
  }

  /**
   * @param {object} registry
   * @param {{provider?:object}} [options] defaults to the shared provider (one worker per page)
   */
  function registerSuperResolutionMethod(registry, options) {
    if (!registry) throw new Error('Registry is required to register AI Upscale ×4.');
    const provider = (options && options.provider) || getSharedSuperResolutionProvider();
    registry.register({
      id: METHOD_ID,
      name: 'AI Upscale ×4',
      description: 'Neural image upscaling using Real-ESRGAN general-x4v3.',
      category: 'Super Resolution',
      workerCapable: true,
      async: true,
      sourceOnly: true,
      preservesInput: true,
      scale: SCALE,
      limits: LIMITS,
      parameters: {
        scale: { type: 'integer', min: SCALE, max: SCALE, default: SCALE, allowed: [SCALE], label: 'Scale' },
      },
      defaults: { scale: SCALE },
      validateParams: validateAiUpscaleParams,
      isCompatible: function (imageInfo) {
        if (!imageInfo || !imageInfo.width || !imageInfo.height) {
          return { ok: false, reason: 'Image dimensions are required.' };
        }
        return { ok: true };
      },
      process: function (frame, params, context) {
        return processAiUpscale(provider, frame, context);
      },
    });
    return provider;
  }

  return {
    AI_UPSCALE_METHOD_ID: METHOD_ID,
    AI_UPSCALE_LIMITS: LIMITS,
    validateAiUpscaleParams: validateAiUpscaleParams,
    createSuperResolutionProvider: createSuperResolutionProvider,
    getSharedSuperResolutionProvider: getSharedSuperResolutionProvider,
    registerSuperResolutionMethod: registerSuperResolutionMethod,
  };
});
```

### Listing A.29 — Super-Resolution Worker entry

Source file: `core/workers/super-resolution.worker.js`

Purpose: The Worker loads frame, result, ONNX Runtime, super-resolution adapter, and tiling modules, then handles messages from the client. It does not load UI code.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — dedicated module Worker for Real-ESRGAN ×4 (Stage 4.2C).
 * Create with: new Worker('/core/workers/super-resolution.worker.js', { type: 'module' })
 * Loads only core frame/result/runtime/adapter code; no UI modules.
 * ONNX Runtime and the model are fetched from /vendor/ (same origin) on INIT.
 */
import '../image-frame.js';
import '../result.js';
import '../adapters/onnx-runtime-adapter.js';
import '../adapters/super-resolution-adapter.js';
import '../adapters/super-resolution-tiling.js';
import './super-resolution-worker-core.js';

const host = self.LumaTrace.createSuperResolutionWorkerHost({
  post: (message, transfer) => self.postMessage(message, transfer || []),
  lumaTrace: self.LumaTrace,
  origin: self.location.origin,
  allowFileUrls: false,
});

self.onmessage = (event) => host.handleMessage(event.data);
```

### Listing A.30 — NAFNet preprocessing, inference, and gated post-processing

Source file: `core/adapters/nafnet-deblur-adapter.js`

Purpose: The NAFNet adapter converts RGBA to NCHW RGB in [0, 1], pads height and width to multiples of 16, runs the model, crops back to the source size, and evaluates quality gates on the raw crop. Only an accepted tensor is clamped to uint8. Source alpha is copied unchanged.

Excerpt, original lines 1–47. This is not the complete file.

```javascript
1|/**
2| * LumaTrace — NAFNet-GoPro-width32 deblur adapter (Stage 5.2D).
3| * ImageFrame RGBA8 → same-size ImageFrame RGBA8 via verified local ONNX + ORT Web 1.31.1 WASM.
4| * Engine registration is via core/methods/nafnet-deblur.js (method id ai-deblur-nafnet-gopro-w32).
5| *
6| * Contract:
7| *   input  float32 NCHW [1,3,H',W'] RGB in [0,1], H'/W' multiples of 16 (zero-pad right/bottom)
8| *   output float32 NCHW same padded size; crop to original H×W; quality gates on raw crop;
9| *   only then clamp to [0,1] for uint8. Alpha restored exactly from the source.
10| */
11|(function (root, factory) {
12|  const api = factory(root);
13|  root.LumaTrace = root.LumaTrace || {};
14|  Object.assign(root.LumaTrace, api);
15|  if (typeof module === 'object' && module.exports) {
16|    module.exports = api;
17|  }
18|})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
19|  'use strict';
20|
21|  const NAFNET_MODEL = Object.freeze({
22|    id: 'nafnet-gopro-w32',
23|    url: '/vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx',
24|    sha256: '4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936',
25|    byteLength: 68893222,
26|    inputName: 'input',
27|    outputName: 'output',
28|    channels: 3,
29|    padderSize: 16,
30|  });
31|
32|  const ORT_RUNTIME = Object.freeze({
33|    version: '1.31.1',
34|    moduleUrl: '/vendor/onnxruntime/ort.wasm.min.mjs',
35|    wasmPaths: '/vendor/onnxruntime/',
36|  });
37|
38|  // Untiled limits: Stage 5.5E hard max 1024² (benchmarked); default soft cap remains 256²
39|  // when callers omit maxInputPixels. Method / Worker always pass the hard max explicitly.
40|  const DEFAULT_MAX_INPUT_PIXELS = 256 * 256;
41|  const HARD_MAX_INPUT_PIXELS = 1024 * 1024;
42|  const HARD_MAX_INPUT_SIDE = 1024;
43|  const MAIN_THREAD_MAX_INPUT_PIXELS = 64 * 64;
44|  const DEFAULT_RUNTIME_TIMEOUT_MS = 30000;
45|  const DEFAULT_SESSION_TIMEOUT_MS = 120000;
46|  // Large full-frame WASM (≈100 s @1024² on Ryzen 7 3700U) needs headroom.
47|  const DEFAULT_INFERENCE_TIMEOUT_MS = 600000;
```

Excerpt, original lines 118–198. This is not the complete file.

```javascript
118|  function padAmount(size, padder) {
119|    return (padder - (size % padder)) % padder;
120|  }
121|
122|  /** Zero-pad NCHW RGB on right and bottom (official NAFNet F.pad). */
123|  function padNchwZero(data, height, width, padder) {
124|    const padH = padAmount(height, padder);
125|    const padW = padAmount(width, padder);
126|    if (!padH && !padW) {
127|      return { data: data, dims: [1, 3, height, width], padH: 0, padW: 0, origH: height, origW: width };
128|    }
129|    const outH = height + padH;
130|    const outW = width + padW;
131|    const planeIn = height * width;
132|    const planeOut = outH * outW;
133|    const out = new Float32Array(3 * planeOut);
134|    for (let c = 0; c < 3; c += 1) {
135|      const srcBase = c * planeIn;
136|      const dstBase = c * planeOut;
137|      for (let y = 0; y < height; y += 1) {
138|        out.set(data.subarray(srcBase + y * width, srcBase + y * width + width), dstBase + y * outW);
139|      }
140|    }
141|    return { data: out, dims: [1, 3, outH, outW], padH: padH, padW: padW, origH: height, origW: width };
142|  }
143|
144|  function cropNchw(data, paddedH, paddedW, origH, origW) {
145|    if (paddedH === origH && paddedW === origW) return data;
146|    const planeIn = paddedH * paddedW;
147|    const planeOut = origH * origW;
148|    const out = new Float32Array(3 * planeOut);
149|    for (let c = 0; c < 3; c += 1) {
150|      const srcBase = c * planeIn;
151|      const dstBase = c * planeOut;
152|      for (let y = 0; y < origH; y += 1) {
153|        out.set(data.subarray(srcBase + y * paddedW, srcBase + y * paddedW + origW), dstBase + y * origW);
154|      }
155|    }
156|    return out;
157|  }
158|
159|  function rgbaToNchw(rgba, width, height) {
160|    const plane = width * height;
161|    const out = new Float32Array(3 * plane);
162|    for (let i = 0; i < plane; i += 1) {
163|      const p = i * 4;
164|      out[i] = U8_TO_UNIT[rgba[p]];
165|      out[plane + i] = U8_TO_UNIT[rgba[p + 1]];
166|      out[2 * plane + i] = U8_TO_UNIT[rgba[p + 2]];
167|    }
168|    return out;
169|  }
170|
171|  /**
172|   * Clamp raw NCHW to uint8 RGBA, restoring source alpha exactly.
173|   * Call only AFTER quality gates accept.
174|   */
175|  function nchwToRgbaClamped(nchw, width, height, sourceRgba) {
176|    const plane = width * height;
177|    const rgba = new Uint8ClampedArray(plane * 4);
178|    for (let i = 0; i < plane; i += 1) {
179|      const p = i * 4;
180|      let r = nchw[i];
181|      let g = nchw[plane + i];
182|      let b = nchw[2 * plane + i];
183|      if (!Number.isFinite(r)) r = 0;
184|      if (!Number.isFinite(g)) g = 0;
185|      if (!Number.isFinite(b)) b = 0;
186|      if (r < 0) r = 0;
187|      else if (r > 1) r = 1;
188|      if (g < 0) g = 0;
189|      else if (g > 1) g = 1;
190|      if (b < 0) b = 0;
191|      else if (b > 1) b = 1;
192|      rgba[p] = Math.round(r * 255);
193|      rgba[p + 1] = Math.round(g * 255);
194|      rgba[p + 2] = Math.round(b * 255);
195|      rgba[p + 3] = sourceRgba[p + 3];
196|    }
197|    return rgba;
198|  }
```

Excerpt, original lines 399–545. This is not the complete file.

```javascript
399|  /**
400|   * Core deblur: returns ProcessingResult. Never mutates the source frame.
401|   */
402|  async function deblurImageFrame(frame, options) {
403|    const opts = options || {};
404|    const { frames, results, gates } = deps();
405|    const steps = [];
406|    const tAll0 = now();
407|
408|    try {
409|      const source = readSourcePixels(frame, frames);
410|      // Immutable copy of source RGBA for alpha restore + mutation checks
411|      const rgbaCopy = new Uint8ClampedArray(source.data);
412|      enforceLimits(source.width, source.height, opts);
413|
414|      await ensureNafnetSession(opts.session || {});
415|      if (!session || !ort) throw adapterError('NAFNet session is not ready.', 'NAFNET_NOT_READY');
416|
417|      const tPre0 = now();
418|      const inputNchw = rgbaToNchw(rgbaCopy, source.width, source.height);
419|      const prepared = padNchwZero(inputNchw, source.height, source.width, NAFNET_MODEL.padderSize);
420|      const preprocessMs = now() - tPre0;
421|
422|      steps.push({
423|        stage: 'preprocess',
424|        ms: preprocessMs,
425|        padH: prepared.padH,
426|        padW: prepared.padW,
427|        padded: prepared.dims.slice(),
428|      });
429|
430|      let feeds = null;
431|      let rawPadded = null;
432|      let rawCropped = null;
433|      const tInf0 = now();
434|      try {
435|        feeds = {
436|          [NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
437|        };
438|        const timeoutMs = opts.timeoutMs || DEFAULT_INFERENCE_TIMEOUT_MS;
439|        const outMap = await withTimeout(session.run(feeds), timeoutMs, 'NAFNet inference');
440|        const outTensor = outMap[NAFNET_MODEL.outputName];
441|        if (!outTensor || !outTensor.data) throw adapterError('Missing model output tensor.', 'NAFNET_INVALID_OUTPUT');
442|        rawPadded = outTensor.data instanceof Float32Array ? outTensor.data : new Float32Array(outTensor.data);
443|        if (outTensor.dims.join(',') !== prepared.dims.join(',')) {
444|          throw adapterError(
445|            'Output dims ' + outTensor.dims + ' != padded input ' + prepared.dims,
446|            'NAFNET_INVALID_OUTPUT'
447|          );
448|        }
449|        rawCropped = cropNchw(rawPadded, prepared.dims[2], prepared.dims[3], prepared.origH, prepared.origW);
450|      } finally {
451|        feeds = null;
452|      }
453|      const inferenceMs = now() - tInf0;
454|
455|      const tPost0 = now();
456|      const gateEval = gates.evaluateNafnetQualityGates(rawCropped, {
457|        height: source.height,
458|        width: source.width,
459|        inputNchw: inputNchw,
460|      });
461|      steps.push({ stage: 'quality_gates', decision: gateEval.decision, gates: gateEval.gates });
462|
463|      if (!gateEval.accepted) {
464|        const postprocessMs = now() - tPost0;
465|        return results.createErrorResult(
466|          {
467|            code: 'NAFNET_QUALITY_REJECTED',
468|            message: 'NAFNet output rejected by quality gates: ' + gateEval.decision + ' — ' +
469|              (gateEval.gates.find(function (g) {
470|                return g.gate === 'D_result_acceptance';
471|              }) || {}).reason,
472|          },
473|          steps,
474|          {
475|            methodId: 'ai-deblur-nafnet-gopro-w32',
476|            modelId: NAFNET_MODEL.id,
477|            modelSha256: sessionInfo && sessionInfo.sha256,
478|            originalSize: [source.width, source.height],
479|            outputSize: null,
480|            durationMs: now() - tAll0,
481|            preprocessMs: preprocessMs,
482|            inferenceMs: inferenceMs,
483|            postprocessMs: postprocessMs,
484|            executionProviders: (sessionInfo && sessionInfo.executionProviders) || ['wasm'],
485|            padding: { padH: prepared.padH, padW: prepared.padW },
486|            qualityGates: gateEval,
487|            clipping: {
488|              clipPct: gateEval.analysis.clipPct,
489|              min: gateEval.analysis.min,
490|              max: gateEval.analysis.max,
491|              maxAbs: gateEval.analysis.maxAbs,
492|              below0: gateEval.analysis.below0,
493|              above1: gateEval.analysis.above1,
494|            },
495|          }
496|        );
497|      }
498|
499|      const outRgba = nchwToRgbaClamped(rawCropped, source.width, source.height, rgbaCopy);
500|      const outFrame = frames.createFrameFromBuffer(source.width, source.height, outRgba);
501|      const postprocessMs = now() - tPost0;
502|      rawPadded = null;
503|      rawCropped = null;
504|
505|      return results.createSuccessResult(
506|        outFrame,
507|        steps.concat([{ stage: 'postprocess', ms: postprocessMs }]),
508|        {
509|          methodId: 'ai-deblur-nafnet-gopro-w32',
510|          modelId: NAFNET_MODEL.id,
511|          modelSha256: sessionInfo && sessionInfo.sha256,
512|          originalSize: [source.width, source.height],
513|          outputSize: [source.width, source.height],
514|          durationMs: now() - tAll0,
515|          preprocessMs: preprocessMs,
516|          inferenceMs: inferenceMs,
517|          postprocessMs: postprocessMs,
518|          executionProviders: (sessionInfo && sessionInfo.executionProviders) || ['wasm'],
519|          padding: { padH: prepared.padH, padW: prepared.padW },
520|          qualityGates: gateEval,
521|          clipping: {
522|            clipPct: gateEval.analysis.clipPct,
523|            min: gateEval.analysis.min,
524|            max: gateEval.analysis.max,
525|            maxAbs: gateEval.analysis.maxAbs,
526|            below0: gateEval.analysis.below0,
527|            above1: gateEval.analysis.above1,
528|          },
529|          qualityNote: 'Quality gates are numerical safety checks only; they do not guarantee visual improvement.',
530|        }
531|      );
532|    } catch (err) {
533|      return results.createErrorResult(
534|        {
535|          code: (err && err.code) || 'NAFNET_FAILED',
536|          message: err && err.message ? err.message : String(err),
537|        },
538|        steps,
539|        {
540|          methodId: 'ai-deblur-nafnet-gopro-w32',
541|          modelId: NAFNET_MODEL.id,
542|          durationMs: now() - tAll0,
543|        }
544|      );
545|    }
```

### Listing A.31 — NAFNet quality-gate decision

Source file: `core/quality/nafnet-quality-gates.js`

Purpose: Gate A rejects non-finite or malformed tensors. Gate B rejects excessive clipping or absolute extremes using calibrated thresholds. Gate C reports residual statistics only. Gate D aggregates the decision. Passing the gates means numerical safety, not visual restoration.

Excerpt, original lines 1–41. This is not the complete file.

```javascript
1|/**
2| * LumaTrace — NAFNet raw-output quality gates (Stage 5.2D).
3| *
4| * Thresholds for Gate B are calibrated from docs/research/nafnet-quality/results.json
5| * (Stage 5.2C), separating 74 stable runs from 12 catastrophic / high-clip cases:
6| *   OK  clipPct max ≈ 14.7%, maxAbs max ≈ 1.23
7| *   BAD clipPct min ≈ 71.1%, maxAbs min ≈ 7.05
8| * Reject thresholds sit in the gap with conservative margin.
9| *
10| * Gate C residual / distribution metrics are DIAGNOSTIC-ONLY: the stored benchmark did not
11| * record input/output mean-std residuals, so inventing reject cutoffs would be unscientific.
12| *
13| * Passing these gates does NOT guarantee visual improvement — only numerical safety.
14| */
15|(function (root, factory) {
16|  const api = factory();
17|  root.LumaTrace = root.LumaTrace || {};
18|  Object.assign(root.LumaTrace, api);
19|  if (typeof module === 'object' && module.exports) {
20|    module.exports = api;
21|  }
22|})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
23|  'use strict';
24|
25|  /**
26|   * Evidence-backed reject thresholds (Stage 5.2C).
27|   * Do not tighten against the known catastrophic regression IDs used in tests.
28|   */
29|  const NAFNET_GATE_THRESHOLDS = Object.freeze({
30|    source: 'docs/research/nafnet-quality/results.json (2026-12-08 Stage 5.2C)',
31|    // Gate B
32|    maxClipPct: 25,
33|    evidenceOkMaxClipPct: 14.7024,
34|    evidenceBadMinClipPct: 71.1238,
35|    maxAbsValue: 2.5,
36|    evidenceOkMaxAbs: 1.22927,
37|    evidenceBadMinAbs: 7.047167,
38|    // Soft warning (still accept) when clip is elevated but below reject
39|    warnClipPct: 10,
40|    warnMaxAbs: 1.15,
41|  });
```

Excerpt, original lines 226–429. This is not the complete file.

```javascript
226|  function evaluateNafnetQualityGates(rawNchw, options) {
227|    const opts = options || {};
228|    const height = opts.height;
229|    const width = opts.width;
230|    const thr = Object.assign({}, NAFNET_GATE_THRESHOLDS, opts.thresholds || {});
231|    const analysis = analyzeNafnetRawOutput(rawNchw, height, width);
232|    const residual = analyzeResidual(opts.inputNchw, rawNchw, height, width);
233|    const gates = [];
234|
235|    // Gate A — Numerical integrity (hard reject)
236|    if (!analysis.valid) {
237|      gates.push(
238|        gateResult({
239|          gate: 'A_numerical_integrity',
240|          decision: 'rejected',
241|          reason: analysis.invalidReason || 'Invalid output tensor.',
242|          measured: {
243|            length: analysis.length,
244|            expectedLength: analysis.expectedLength,
245|            nan: analysis.nan,
246|            posInf: analysis.posInf,
247|            negInf: analysis.negInf,
248|          },
249|          threshold: null,
250|          meta: { channels: 3, height: height, width: width },
251|        })
252|      );
253|    } else if (analysis.nan || analysis.posInf || analysis.negInf) {
254|      gates.push(
255|        gateResult({
256|          gate: 'A_numerical_integrity',
257|          decision: 'rejected',
258|          reason: 'Non-finite values in raw output.',
259|          measured: { nan: analysis.nan, posInf: analysis.posInf, negInf: analysis.negInf },
260|          threshold: 0,
261|        })
262|      );
263|    } else {
264|      gates.push(
265|        gateResult({
266|          gate: 'A_numerical_integrity',
267|          decision: 'accepted',
268|          reason: 'Finite tensor with expected shape.',
269|          measured: { length: analysis.length, nan: 0, inf: 0 },
270|          threshold: null,
271|        })
272|      );
273|    }
274|
275|    // Gate B — Clipping risk (hard reject from 5.2C gap)
276|    if (analysis.valid && !(analysis.nan || analysis.posInf || analysis.negInf)) {
277|      if (analysis.clipPct > thr.maxClipPct) {
278|        gates.push(
279|          gateResult({
280|            gate: 'B_clipping_risk',
281|            decision: 'rejected',
282|            reason: 'Clipping percentage exceeds calibrated reject threshold.',
283|            measured: {
284|              clipPct: analysis.clipPct,
285|              below0: analysis.below0,
286|              above1: analysis.above1,
287|              min: analysis.min,
288|              max: analysis.max,
289|              maxAbs: analysis.maxAbs,
290|            },
291|            threshold: thr.maxClipPct,
292|            meta: {
293|              evidenceOkMaxClipPct: thr.evidenceOkMaxClipPct,
294|              evidenceBadMinClipPct: thr.evidenceBadMinClipPct,
295|              source: thr.source,
296|            },
297|          })
298|        );
299|      } else if (analysis.maxAbs > thr.maxAbsValue) {
300|        gates.push(
301|          gateResult({
302|            gate: 'B_clipping_risk',
303|            decision: 'rejected',
304|            reason: 'Absolute extreme exceeds calibrated reject threshold.',
305|            measured: {
306|              clipPct: analysis.clipPct,
307|              min: analysis.min,
308|              max: analysis.max,
309|              maxAbs: analysis.maxAbs,
310|            },
311|            threshold: thr.maxAbsValue,
312|            meta: {
313|              evidenceOkMaxAbs: thr.evidenceOkMaxAbs,
314|              evidenceBadMinAbs: thr.evidenceBadMinAbs,
315|              source: thr.source,
316|            },
317|          })
318|        );
319|      } else if (analysis.clipPct > thr.warnClipPct || analysis.maxAbs > thr.warnMaxAbs) {
320|        gates.push(
321|          gateResult({
322|            gate: 'B_clipping_risk',
323|            decision: 'warning',
324|            reason: 'Elevated clipping or extremes; still below reject thresholds.',
325|            measured: {
326|              clipPct: analysis.clipPct,
327|              maxAbs: analysis.maxAbs,
328|              min: analysis.min,
329|              max: analysis.max,
330|            },
331|            threshold: { warnClipPct: thr.warnClipPct, warnMaxAbs: thr.warnMaxAbs },
332|          })
333|        );
334|      } else {
335|        gates.push(
336|          gateResult({
337|            gate: 'B_clipping_risk',
338|            decision: 'accepted',
339|            reason: 'Clipping and extremes within calibrated bounds.',
340|            measured: {
341|              clipPct: analysis.clipPct,
342|              maxAbs: analysis.maxAbs,
343|              min: analysis.min,
344|              max: analysis.max,
345|            },
346|            threshold: { maxClipPct: thr.maxClipPct, maxAbsValue: thr.maxAbsValue },
347|          })
348|        );
349|      }
350|    } else {
351|      gates.push(
352|        gateResult({
353|          gate: 'B_clipping_risk',
354|          decision: 'rejected',
355|          reason: 'Skipped / failed because Gate A already failed.',
356|          measured: { clipPct: analysis.clipPct, maxAbs: analysis.maxAbs },
357|          threshold: thr.maxClipPct,
358|        })
359|      );
360|    }
361|
362|    // Gate C — Output integrity (diagnostic only)
363|    gates.push(
364|      gateResult({
365|        gate: 'C_output_integrity',
366|        decision: 'diagnostic',
367|        reason:
368|          'Residual / distribution metrics are reported only; Stage 5.2C did not store enough residual statistics to set a reject threshold without inventing one.',
369|        measured: {
370|          outputMean: analysis.mean,
371|          outputStd: analysis.std,
372|          residual: residual,
373|          perChannel: analysis.channels.map(function (ch) {
374|            return { name: ch.name, mean: ch.mean, min: ch.min, max: ch.max, below0: ch.below0, above1: ch.above1 };
375|          }),
376|        },
377|        threshold: null,
378|        meta: { enforcing: false },
379|      })
380|    );
381|
382|    // Gate D — aggregate decision
383|    const rejected = gates.some(function (g) {
384|      return g.decision === 'rejected';
385|    });
386|    const warning = gates.some(function (g) {
387|      return g.decision === 'warning';
388|    });
389|    let decision = 'accepted';
390|    let reason = 'All enforcing gates passed.';
391|    if (rejected) {
392|      decision = 'rejected';
393|      const first = gates.find(function (g) {
394|        return g.decision === 'rejected';
395|      });
396|      reason = first ? first.gate + ': ' + first.reason : 'Rejected by quality gates.';
397|    } else if (warning) {
398|      decision = 'warning';
399|      reason = 'Accepted with warnings.';
400|    }
401|
402|    gates.push(
403|      gateResult({
404|        gate: 'D_result_acceptance',
405|        decision: decision,
406|        reason: reason,
407|        measured: { rejected: rejected, warning: warning },
408|        threshold: null,
409|        meta: {
410|          note: 'Passing gates does not guarantee visual deblurring quality.',
411|        },
412|      })
413|    );
414|
415|    return {
416|      decision: decision,
417|      accepted: decision === 'accepted' || decision === 'warning',
418|      gates: gates,
419|      analysis: analysis,
420|      residual: residual,
421|      thresholds: {
422|        maxClipPct: thr.maxClipPct,
423|        maxAbsValue: thr.maxAbsValue,
424|        warnClipPct: thr.warnClipPct,
425|        warnMaxAbs: thr.warnMaxAbs,
426|        source: thr.source,
427|      },
428|    };
429|  }
```

### Listing A.32 — NAFNet AI Deblurring method registration

Source file: `core/methods/nafnet-deblur.js`

Purpose: This module registers ai-deblur-nafnet-gopro-w32. The method has no user parameters, enforces the 1024-pixel and 1 MP limits, and requires the output size to match the source. A quality-gate rejection is returned as NAFNET_QUALITY_REJECTED and does not publish an image.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — AI Deblurring (NAFNet-GoPro-width32) as a registered enhancement method.
 *
 * Runs only through the NAFNet Worker client (core/workers/nafnet-deblur-client.js):
 * no inference on the calling thread, one worker and one ONNX session per provider.
 * No tiling, resizing, or automatic fallback. Quality gates remain inside the adapter.
 * process() returns a Promise, so the pipeline/engine return Promise<ProcessingResult>.
 *
 * Pipeline context fields used:
 *   onProgress(event)   { methodId, stepIndex, requestId, stage, percent }
 *   signal              AbortSignal — hard cancel via worker terminate
 *   nafnetDeblur        { timeoutMs?, maxInputPixels? } — optional request budgets
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const METHOD_ID = 'ai-deblur-nafnet-gopro-w32';
  const HARD_MAX_SIDE = 1024;
  const HARD_MAX_INPUT_PIXELS = 1024 * 1024;
  const LIMITS = Object.freeze({
    maxInputSide: HARD_MAX_SIDE,
    maxInputPixels: HARD_MAX_INPUT_PIXELS,
  });
  const CONTEXT_OPTION_KEYS = ['timeoutMs', 'maxInputPixels'];
  const PROGRESS_FIELDS = ['stage', 'percent'];

  function LT() {
    return root.LumaTrace || {};
  }

  function now() {
    return root.performance && root.performance.now ? root.performance.now() : Date.now();
  }

  function hardMaxSide() {
    const api = LT();
    return typeof api.NAFNET_HARD_MAX_INPUT_SIDE === 'number' ? api.NAFNET_HARD_MAX_INPUT_SIDE : HARD_MAX_SIDE;
  }

  function hardMaxPixels() {
    const api = LT();
    return typeof api.NAFNET_HARD_MAX_INPUT_PIXELS === 'number'
      ? api.NAFNET_HARD_MAX_INPUT_PIXELS
      : HARD_MAX_INPUT_PIXELS;
  }

  function nafError(code, message, extra) {
    const err = new Error(message);
    err.code = code;
    if (extra) Object.assign(err, extra);
    return err;
  }

  /**
   * Owns (or wraps) the single NAFNet worker client used by AI Deblurring.
   * Independent of the Super-Resolution provider / worker / session.
   * @param {{client?:object, createClient?:()=>object, clientOptions?:object}} [options]
   */
  function createNafnetDeblurProvider(options) {
    const opts = options || {};
    let owned = null;

    function getClient() {
      if (opts.client) return opts.client;
      if (owned && !(owned.getState && owned.getState().disposed)) return owned;
      if (typeof opts.createClient === 'function') {
        owned = opts.createClient();
      } else if (typeof LT().createNafnetDeblurWorkerClient === 'function' && typeof root.Worker === 'function') {
        owned = LT().createNafnetDeblurWorkerClient(opts.clientOptions);
      } else {
        throw nafError(
          'WORKER_UNAVAILABLE',
          'AI Deblurring requires Web Worker support and nafnet-deblur-client.js; it never runs on the main thread.'
        );
      }
      return owned;
    }

    return {
      getClient: getClient,
      dispose: function () {
        if (owned) owned.dispose();
        owned = null;
      },
      getState: function () {
        const c = opts.client || owned;
        return c && typeof c.getState === 'function' ? c.getState() : null;
      },
    };
  }

  let sharedProvider = null;
  function getSharedNafnetDeblurProvider() {
    if (!sharedProvider) sharedProvider = createNafnetDeblurProvider();
    return sharedProvider;
  }

  function validateNafnetDeblurParams(input) {
    const src = input || {};
    const errors = [];
    for (const key of Object.keys(src)) {
      errors.push('Unknown parameter "' + key + '" for AI Deblurring.');
    }
    return errors.length ? { ok: false, errors: errors, params: null } : { ok: true, errors: [], params: {} };
  }

  function sizeCompatibility(imageInfo) {
    if (!imageInfo || !imageInfo.width || !imageInfo.height) {
      return { ok: false, reason: 'Image dimensions are required.' };
    }
    const w = Number(imageInfo.width);
    const h = Number(imageInfo.height);
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
      return { ok: false, reason: 'AI Deblurring requires positive integer dimensions.' };
    }
    const sideLimit = hardMaxSide();
    if (w > sideLimit || h > sideLimit) {
      return {
        ok: false,
        reason:
          'Image ' +
          w +
          'x' +
          h +
          ' exceeds the ' +
          sideLimit +
          ' px side limit for AI Deblurring.',
      };
    }
    if (w * h > hardMaxPixels()) {
      return {
        ok: false,
        reason:
          'Image ' +
          w +
          'x' +
          h +
          ' exceeds the ' +
          hardMaxPixels() +
          ' pixel limit for AI Deblurring.',
      };
    }
    return { ok: true };
  }

  function checkFrame(frame) {
    const w = frame && frame.width;
    const h = frame && frame.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
      throw nafError('INVALID_INPUT', 'AI Deblurring requires an image with positive integer dimensions.');
    }
    const sideLimit = hardMaxSide();
    if (w > sideLimit || h > sideLimit) {
      throw nafError(
        'INPUT_TOO_LARGE',
        'Image ' + w + 'x' + h + ' exceeds the ' + sideLimit + ' px side limit for AI Deblurring.'
      );
    }
    if (w * h > hardMaxPixels()) {
      throw nafError(
        'INPUT_TOO_LARGE',
        'Image ' + w + 'x' + h + ' exceeds the ' + hardMaxPixels() + ' pixel limit for AI Deblurring.'
      );
    }
  }

  function buildMeta(workerMeta, frame, requestId, startedAt) {
    const m = workerMeta || {};
    const meta = {
      methodId: METHOD_ID,
      requestId: requestId,
      modelId: m.modelId || null,
      modelSha256: m.modelSha256 || null,
      executionProvider: (m.executionProviders && m.executionProviders[0]) || m.executionProvider || null,
      original: { width: frame.width, height: frame.height },
      output: m.outputSize
        ? { width: m.outputSize[0], height: m.outputSize[1] }
        : m.output || null,
      durationMs: now() - startedAt,
      workerDurationMs: m.durationMs,
      timings: {
        preprocessMs: m.preprocessMs,
        inferenceMs: m.inferenceMs,
        postprocessMs: m.postprocessMs,
      },
      padding: m.padding || null,
      qualityGates: m.qualityGates || null,
      clipping: m.clipping || null,
      qualityNote: m.qualityNote || null,
      worker: m.worker || null,
    };
    if (m.failedStage) meta.failedStage = m.failedStage;
    if (m.causeCode) meta.causeCode = m.causeCode;
    return meta;
  }

  async function processNafnetDeblur(provider, frame, context) {
    const ctx = context || {};
    const startedAt = now();
    const report = typeof ctx.setStepMeta === 'function' ? ctx.setStepMeta : function () {};
    checkFrame(frame);
    if (ctx.signal && ctx.signal.aborted) {
      throw nafError('CANCELLED', 'AI Deblurring was cancelled before it started.');
    }

    const extra = ctx.nafnetDeblur || {};
    for (const key of Object.keys(extra)) {
      if (CONTEXT_OPTION_KEYS.indexOf(key) === -1) {
        throw nafError('INVALID_PARAMS', 'Unknown nafnetDeblur option "' + key + '".');
      }
    }
    if (extra.maxInputPixels != null) {
      const requested = Number(extra.maxInputPixels);
      if (!Number.isFinite(requested) || requested < 1 || requested > hardMaxPixels()) {
        throw nafError(
          'INVALID_PARAMS',
          'nafnetDeblur.maxInputPixels must be between 1 and ' + hardMaxPixels() + '.'
        );
      }
    }

    const client = provider.getClient();
    let requestId = null;
    const onProgress = typeof ctx.onProgress === 'function' ? ctx.onProgress : null;
    const emit = function (fields) {
      if (!onProgress) return;
      try {
        onProgress(
          Object.assign({ methodId: METHOD_ID, stepIndex: ctx.stepIndex || 0, requestId: requestId }, fields)
        );
      } catch (e) {
        // progress listeners must not affect processing
      }
    };

    // Input is never transferred: the client copies RGBA for the worker, source stays intact.
    const task = client.deblur(frame, {
      signal: ctx.signal,
      transferInput: false,
      timeoutMs: extra.timeoutMs,
      maxInputPixels: extra.maxInputPixels != null ? Number(extra.maxInputPixels) : hardMaxPixels(),
      onProgress: function (p) {
        if (p && p.requestId) requestId = p.requestId;
        const fields = { requestId: requestId };
        for (const key of PROGRESS_FIELDS) if (p && p[key] !== undefined) fields[key] = p[key];
        emit(fields);
      },
    });
    if (task && task.requestId) requestId = task.requestId;

    let result;
    try {
      result = await (task && task.promise ? task.promise : task);
    } catch (err) {
      const meta = { methodId: METHOD_ID, requestId: requestId, durationMs: now() - startedAt };
      if (err && err.causeCode) meta.causeCode = err.causeCode;
      report(meta);
      throw nafError((err && err.code) || 'NAFNET_FAILED', (err && err.message) || String(err));
    }

    const meta = buildMeta(result && result.meta, frame, requestId, startedAt);
    if (!result || !result.ok) {
      const first = (result && result.errors && result.errors[0]) || {};
      report(meta);
      throw nafError(
        first.code || 'NAFNET_FAILED',
        first.message || 'AI Deblurring failed.',
        first.code === 'NAFNET_QUALITY_REJECTED'
          ? { qualityGates: meta.qualityGates, clipping: meta.clipping }
          : undefined
      );
    }
    const image = result.image;
    if (!image || image.width !== frame.width || image.height !== frame.height) {
      report(meta);
      throw nafError('NAFNET_INVALID_OUTPUT', 'AI Deblurring output must match the source dimensions.');
    }
    meta.output = { width: image.width, height: image.height };
    report(meta);
    emit({ stage: 'complete', percent: 100 });
    return image;
  }

  /**
   * @param {object} registry
   * @param {{provider?:object}} [options] defaults to the shared provider (one worker per page)
   */
  function registerNafnetDeblurMethod(registry, options) {
    if (!registry) throw new Error('Registry is required to register AI Deblurring.');
    const provider = (options && options.provider) || getSharedNafnetDeblurProvider();
    registry.register({
      id: METHOD_ID,
      name: 'AI Deblurring',
      description: 'Neural motion deblurring using NAFNet-GoPro-width32 (verified ONNX, WASM).',
      category: 'deblurring',
      workerCapable: true,
      async: true,
      sourceOnly: true,
      preservesInput: true,
      limits: LIMITS,
      parameters: {},
      defaults: {},
      validateParams: validateNafnetDeblurParams,
      isCompatible: function (imageInfo) {
        return sizeCompatibility(imageInfo);
      },
      process: function (frame, params, context) {
        return processNafnetDeblur(provider, frame, context);
      },
    });
    return provider;
  }

  return {
    NAFNET_DEBLUR_METHOD_ID: METHOD_ID,
    NAFNET_DEBLUR_LIMITS: LIMITS,
    validateNafnetDeblurParams: validateNafnetDeblurParams,
    createNafnetDeblurProvider: createNafnetDeblurProvider,
    getSharedNafnetDeblurProvider: getSharedNafnetDeblurProvider,
    registerNafnetDeblurMethod: registerNafnetDeblurMethod,
  };
});
```

### Listing A.33 — NAFNet Worker entry

Source file: `core/workers/nafnet-deblur.worker.js`

Purpose: The NAFNet Worker is independent of the Super-Resolution Worker. It loads the quality gates and the NAFNet adapter, then handles deblur requests.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — dedicated module Worker for NAFNet deblur (Stage 5.2D).
 * Create with: new Worker('/core/workers/nafnet-deblur.worker.js', { type: 'module' })
 * Independent of the Super-Resolution worker lifecycle.
 */
import '../image-frame.js';
import '../result.js';
import '../quality/nafnet-quality-gates.js';
import '../adapters/nafnet-deblur-adapter.js';
import './nafnet-worker-core.js';

const host = self.LumaTrace.createNafnetWorkerHost({
  post: (message, transfer) => self.postMessage(message, transfer || []),
  lumaTrace: self.LumaTrace,
  origin: self.location.origin,
  allowFileUrls: false,
});

self.onmessage = (event) => host.handleMessage(event.data);
```

## A.9. Result handling and image export

A successful engine result exposes a processed canvas to the UI. Compare uses that canvas together with the original image. Export operates only on the processed canvas. PNG keeps alpha. JPEG is composited onto a white background because the format has no alpha channel. JPEG and WEBP use a quality value; the UI default is 92.

Failed, cancelled, superseded, or quality-rejected runs do not replace the last successful processed canvas.


### Listing A.34 — Processed-image export

Source file: `core/export.js`

Purpose: exportProcessedImage prepares a canvas, optionally fills white for JPEG, and encodes PNG, JPEG, or WEBP through canvas.toBlob. Filenames are sanitised and given the extension that matches the selected MIME type.

This listing is the complete current file.

```javascript
/**
 * LumaTrace — export helpers for processed canvases.
 */
(function (root, factory) {
  const api = factory();
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_EXPORT_NAME = 'lumatrace-result';

  const MIME_EXTENSIONS = Object.freeze({
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
  });

  function extensionForMime(mime) {
    return MIME_EXTENSIONS[mime] || 'png';
  }

  function buildDownloadFilename(name, mime) {
    const base = String(name || '').trim() || DEFAULT_EXPORT_NAME;
    const clean = base.replace(/[\\/:*?"<>|]+/g, '_');
    return clean + '.' + extensionForMime(mime);
  }

  /**
   * Prepare a canvas for export. JPEG has no alpha — fill white first.
   * @param {HTMLCanvasElement} source
   * @param {string} mime
   * @returns {HTMLCanvasElement}
   */
  function prepareExportCanvas(source, mime) {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(source, 0, 0);
    return canvas;
  }

  /**
   * @param {HTMLCanvasElement} processed
   * @param {{mime:string,quality:number,filename:string}} options
   * @returns {Promise<{blob:Blob,filename:string}>}
   */
  function exportProcessedImage(processed, options) {
    const mime = options.mime || 'image/png';
    const quality = options.quality != null ? options.quality : 0.92;
    const filename = buildDownloadFilename(options.filename, mime);
    const canvas = prepareExportCanvas(processed, mime);

    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('Не вдалося сформувати файл.'));
            return;
          }
          resolve({ blob, filename });
        },
        mime,
        quality
      );
    });
  }

  return {
    DEFAULT_EXPORT_NAME,
    MIME_EXTENSIONS,
    extensionForMime,
    buildDownloadFilename,
    prepareExportCanvas,
    exportProcessedImage,
  };
});
```

## A.10. Components represented only by description

The following production files are part of the running application but are not reproduced in full, because their behaviour is already represented by the listings above or because they are presentation-only:

- `frontend/css/app.css` — visual layout only.
- `core/quality/enhancement-analysis.js` — converts a quality-metric comparison into Ukrainian diagnostic sentences. It does not compute the metrics themselves.
- `core/workers/super-resolution-client.js`, `core/workers/super-resolution-worker-core.js` — client and Worker host for AI Upscale.
- `core/workers/nafnet-deblur-client.js`, `core/workers/nafnet-worker-core.js` — client and Worker host for NAFNet.
- `core/adapters/super-resolution-adapter.js` — untiled Real-ESRGAN pre-processing and post-processing used by the tiling path.

Research experiment runners under `research/experiments/` are intentionally omitted from the production listings.

## A.11. Limitations of this appendix

- Large files are represented by excerpts. The excerpts keep original line numbers and are marked as incomplete.
- Vendor bundles (`opencv.js`, ONNX Runtime scripts, WASM binaries) and ONNX weight files are omitted because they are external or binary dependencies.
- Historical comments inside some adapter files lag behind the current UI integration. The descriptions in this appendix follow the current engine registration and UI method cards.
- `README.md` and `docs/architecture.md` are outdated relative to the current implementation and should not be used as the source of truth for available methods.
- The Worker compatibility report in `core/engine.js` still contains older timing notes. Production size limits are defined by the method modules and the tiling module.
