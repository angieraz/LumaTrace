# ДОДАТОК А. СТРУКТУРА ПРОЄКТУ ТА КЛЮЧОВІ ФРАГМЕНТИ ВИХІДНОГО КОДУ

## А.1. Короткий опис проєкту

LumaTrace — клієнтська система аналізу зображень і підвищення їхньої якості. Завантаження, статистичний аналіз, класичне та нейромережеве покращення, порівняння й експорт виконуються в браузері. Локальний сервер лише роздає статичні файли. Застосунок не має серверної частини обробки зображень і не надсилає зображення на віддалений API.

Інтерфейс розміщено в `frontend/`. Алгоритми, реєстр методів, конвеєр обробки, адаптери OpenCV і ONNX Runtime та модулі оцінювання якості розміщено в `core/`. Локальні середовища виконання та ваги виробничих моделей зберігаються в `vendor/`.

У виробничому інтерфейсі реалізовано такі методи: автоматичний режим, яскравість, контраст, насиченість, різкість, збалансований режим, CLAHE, медіанний фільтр, гаусове згладжування, двосторонній фільтр, Unsharp Mask, AI Upscale ×4 на основі Real-ESRGAN `general-x4v3` та AI Deblurring на основі NAFNet-GoPro-width32. Автоматичний режим обирає лише базовий метод за результатами статистичного аналізу.

## А.2. Структура каталогів проєкту

Нижче наведено основні каталоги та файли виробничої реалізації. З дерева вилучено залежності, кеші, згенеровані файли та бінарні файли моделей.

```text
LumaTrace_photo/
├── index.html
├── package.json
├── frontend/
│   ├── index.html
│   ├── css/app.css
│   └── js/app.js
├── core/
│   ├── image-io.js
│   ├── image-frame.js
│   ├── analysis.js
│   ├── enhance.js
│   ├── export.js
│   ├── result.js
│   ├── registry.js
│   ├── pipeline.js
│   ├── engine.js
│   ├── opencv/
│   │   └── opencv-loader.js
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
├── vendor/
│   ├── opencv/
│   ├── onnxruntime/
│   └── models/
│       ├── realesr-general-x4v3/
│       └── nafnet-gopro-w32/
├── scripts/
│   └── dev-server.mjs
├── tests/
└── docs/
```

Призначення основних компонентів:

- `frontend/index.html`, `frontend/js/app.js`, `frontend/css/app.css` — інтерфейс користувача: завантаження, вибір методу, порівняння та експорт.
- `core/image-io.js` — перевірка вхідного файлу.
- `core/analysis.js` — статистичний аналіз яскравості, контрасту й насиченості.
- `core/quality/` — довідкові діагностичні показники без еталонного зображення та числові перевірки результату NAFNet.
- `core/registry.js`, `core/pipeline.js`, `core/engine.js`, `core/result.js` — реєстрація методів, послідовне виконання та стандартизований результат.
- `core/enhance.js`, `core/methods/builtin.js` — класичні коригування яскравості, контрасту, насиченості та локальної різкості.
- `core/opencv/`, `core/adapters/opencv-adapter.js`, методи OpenCV — CLAHE, приглушення шуму та Unsharp Mask.
- `core/adapters/onnx-runtime-adapter.js`, модулі суперроздільності та Worker — AI Upscale ×4.
- `core/adapters/nafnet-deblur-adapter.js`, метод NAFNet і окремий Worker — відновлення різкості для рухового розмиття.
- `core/export.js` — збереження результату у форматах PNG, JPEG і WEBP.
- `scripts/dev-server.mjs` — локальний сервер розробки.

Каталоги `research/` і `docs/research/` містять дослідницькі матеріали та не є виробничими модулями застосунку.

## А.3. Ключові фрагменти вихідного коду


### Лістинг A.1 — Перевірка вхідного файлу зображення

Файл: `core/image-io.js` (рядки 15–41)

```javascript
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
```

Функція `validateImageFile` приймає лише файли PNG, JPEG і WEBP. Перевірка виконується за MIME-типом або, якщо тип порожній, за розширенням імені файлу. Цей фрагмент використовується перед декодуванням зображення в інтерфейсі.

### Лістинг A.2 — Завантаження зображення в інтерфейсі

Файл: `frontend/js/app.js` (рядки 928–943)

```javascript
  function loadFile(file) {
    const validation = LT.validateImageFile(file);
    if (!validation.ok) {
      toast(validation.reason);
      return;
    }

    invalidatePendingProcessing();
    state.processed = null;
    state.lastResult = null;
    resetQualityMetricsUi('Завантажено нове зображення. Застосуйте метод, щоб оновити показники.');

    const url = urlTracker.create(file);
    const img = new Image();
    img.onload = () => {
      state.original = img;
```

Функція `loadFile` спочатку викликає перевірку файлу. Якщо файл прийнято, браузер створює об’єктне посилання та декодує зображення. Після успішного завантаження зберігається оригінал і запускається аналіз.

### Лістинг A.3 — Статистичний аналіз зображення

Файл: `core/analysis.js` (рядки 120–136)

```javascript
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
```

Функція `analyzeImage` зменшує широке зображення до ширини не більше 500 пікселів, обчислює статистичні показники та формує рекомендацію методу. Аналіз вимірює характеристики зображення і не змінює вихідні пікселі.

### Лістинг A.4 — Рекомендація методу за результатами аналізу

Файл: `core/analysis.js` (рядки 69–81)

```javascript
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
```

Функція `recommendMethod` обирає базовий метод за середньою яскравістю, стандартним відхиленням яскравості та середньою насиченістю. Автоматичний режим використовує цю рекомендацію і не обирає CLAHE, методи приглушення шуму, Unsharp Mask або нейромережеві методи.

### Лістинг A.5 — Обчислення діагностичних показників якості

Файл: `core/quality/quality-metrics.js` (рядки 246–259)

```javascript
    const mean = scan.sum / scan.opaque;
    const variance = Math.max(0, scan.sum2 / scan.opaque - mean * mean);
    const rms01 = Math.sqrt(variance) / 255;
    const p5 = utils.percentileFromHistogram(scan.hist, scan.opaque, pLow);
    const p95 = utils.percentileFromHistogram(scan.hist, scan.opaque, pHigh);
    const p1 = utils.percentileFromHistogram(scan.hist, scan.opaque, 1);
    const p99 = utils.percentileFromHistogram(scan.hist, scan.opaque, 99);
    const span = p5 != null && p95 != null ? p95 - p5 : null;
    const percentileContrast = span != null ? span / 255 : null;

    const hood = scanNeighborhood(data, width, height);
    const sharpnessAvailable = hood.count > 0;
    const sharpnessValue = sharpnessAvailable ? hood.tenengradSum / hood.count : null;
    const noiseValue = sharpnessAvailable ? IMMERKAER_SCALE * (hood.immerkaerSum / hood.count) : null;
```

Фрагмент обчислює середню яскравість, RMS-контраст, стійкий діапазон p5–p95, а також показники різкості Tenengrad і оцінки шуму Immerkaer. Ці величини є окремими діагностичними індикаторами і не утворюють єдиної оцінки якості.

### Лістинг A.6 — Оператор різкості Tenengrad

Файл: `core/quality/metric-utils.js` (рядки 141–152)

```javascript
  function tenengradAt(data, width, x, y) {
    const a = lumaAt(data, width, x - 1, y - 1);
    const b = lumaAt(data, width, x, y - 1);
    const c = lumaAt(data, width, x + 1, y - 1);
    const d = lumaAt(data, width, x - 1, y);
    const f = lumaAt(data, width, x + 1, y);
    const g = lumaAt(data, width, x - 1, y + 1);
    const h = lumaAt(data, width, x, y + 1);
    const i = lumaAt(data, width, x + 1, y + 1);
    const gx = -a + c - 2 * d + 2 * f - g + i;
    const gy = -a - 2 * b - c + g + 2 * h + i;
    return gx * gx + gy * gy;
```

Функція `tenengradAt` обчислює енергію градієнта яскравості в околі пікселя за оператором Собеля. Її використовують діагностичні показники на сторінці порівняння. Обчислення не змінює зображення.

### Лістинг A.7 — Реєстрація методів у рушії обробки

Файл: `core/engine.js` (рядки 146–166)

```javascript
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
```

Функція `createEnhancementEngine` створює реєстр і підключає базові методи, CLAHE, методи приглушення шуму та Unsharp Mask. Окремо в тому самому конструкторі реєструються AI Upscale ×4 і AI Deblurring. Така схема дає змогу додавати метод через реєстрацію без переписування конвеєра.

### Лістинг A.8 — Виконання кроку конвеєра обробки

Файл: `core/pipeline.js` (рядки 131–150)

```javascript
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
```

Конвеєр перевіряє параметри методу і викликає його функцію `process`. Синхронний метод одразу повертає новий кадр. Асинхронний метод, зокрема нейромережевий, повертає Promise, після чого конвеєр продовжує виконання.

### Лістинг A.9 — CLAHE на каналі яскравості

Файл: `core/methods/clahe.js` (рядки 153–173)

```javascript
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
```

Для кольорового зображення CLAHE перетворює RGB у простір Lab, вирівнює лише канал L і повертає результат у RGB. Обмеження контрасту та розмір сітки задаються параметрами методу. Обробка виконується через локальний OpenCV.js.

### Лістинг A.10 — Медіанний фільтр

Файл: `core/methods/median-blur.js` (рядки 65–77)

```javascript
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
```

Медіанний фільтр викликає `cv.medianBlur` з непарним розміром ядра. Метод призначений для імпульсного шуму і використовує спільний допоміжний механізм OpenCV, який зберігає альфа-канал.

### Лістинг A.11 — Гаусове згладжування

Файл: `core/methods/gaussian-blur.js` (рядки 89–103)

```javascript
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
```

Гаусове згладжування викликає `cv.GaussianBlur` із заданими розміром ядра та параметром sigma. Метод зменшує зернистий шум і водночас пом’якшує дрібні деталі.

### Лістинг A.12 — Двосторонній фільтр

Файл: `core/methods/bilateral-filter.js` (рядки 120–133)

```javascript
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
```

Двосторонній фільтр викликає `cv.bilateralFilter` з параметрами діаметра, `sigmaColor` і `sigmaSpace`. Метод зменшує шум і краще зберігає краї, ніж звичайне гаусове згладжування.

### Лістинг A.13 — Підвищення різкості методом Unsharp Mask

Файл: `core/methods/unsharp-mask.js` (рядки 107–133)

```javascript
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
```

Unsharp Mask будує розмиту копію каналу яскравості, обчислює маску деталей, пригнічує слабкі різниці порогом і додає підсилену маску до оригіналу. Це класичне підвищення різкості, а не відновлення розмиття шляхом деконволюції.

### Лістинг A.14 — Модель Real-ESRGAN і середовище ONNX Runtime

Файл: `core/adapters/onnx-runtime-adapter.js` (рядки 16–31)

```javascript
  const SR_MODEL = Object.freeze({
    id: 'realesr-general-x4v3',
    url: '/vendor/models/realesr-general-x4v3/realesr-general-x4v3.onnx',
    sha256: '1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112',
    byteLength: 4866417,
    inputName: 'input',
    outputName: 'output',
    scale: 4,
    channels: 3,
  });

  const ORT_RUNTIME = Object.freeze({
    version: '1.31.1',
    moduleUrl: '/vendor/onnxruntime/ort.wasm.min.mjs',
    wasmPaths: '/vendor/onnxruntime/',
  });
```

Адаптер фіксує ідентифікатор виробничої моделі `realesr-general-x4v3`, локальний шлях до ваг, контрольну суму SHA-256 і масштаб ×4. Обчислення виконується через локальний ONNX Runtime Web версії 1.31.1.

### Лістинг A.15 — Запуск AI Upscale ×4 у Worker і перевірка розміру результату

Файл: `core/methods/super-resolution.js` (рядки 166–197)

```javascript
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
```

Метод `ai-upscale-x4` передає кадр клієнту окремого Worker і не виконує інференс у головному потоці. Після обробки перевіряється, що ширина і висота результату точно в чотири рази більші за розміри джерела. Виробничий Worker використовує тайлінг із розміром плитки 256 і перекриттям 32.

### Лістинг A.16 — Інференс NAFNet і числові перевірки результату

Файл: `core/adapters/nafnet-deblur-adapter.js` (рядки 417–461)

```javascript
      const tPre0 = now();
      const inputNchw = rgbaToNchw(rgbaCopy, source.width, source.height);
      const prepared = padNchwZero(inputNchw, source.height, source.width, NAFNET_MODEL.padderSize);
      const preprocessMs = now() - tPre0;

      steps.push({
        stage: 'preprocess',
        ms: preprocessMs,
        padH: prepared.padH,
        padW: prepared.padW,
        padded: prepared.dims.slice(),
      });

      let feeds = null;
      let rawPadded = null;
      let rawCropped = null;
      const tInf0 = now();
      try {
        feeds = {
          [NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
        };
        const timeoutMs = opts.timeoutMs || DEFAULT_INFERENCE_TIMEOUT_MS;
        const outMap = await withTimeout(session.run(feeds), timeoutMs, 'NAFNet inference');
        const outTensor = outMap[NAFNET_MODEL.outputName];
        if (!outTensor || !outTensor.data) throw adapterError('Missing model output tensor.', 'NAFNET_INVALID_OUTPUT');
        rawPadded = outTensor.data instanceof Float32Array ? outTensor.data : new Float32Array(outTensor.data);
        if (outTensor.dims.join(',') !== prepared.dims.join(',')) {
          throw adapterError(
            'Output dims ' + outTensor.dims + ' != padded input ' + prepared.dims,
            'NAFNET_INVALID_OUTPUT'
          );
        }
        rawCropped = cropNchw(rawPadded, prepared.dims[2], prepared.dims[3], prepared.origH, prepared.origW);
      } finally {
        feeds = null;
      }
      const inferenceMs = now() - tInf0;

      const tPost0 = now();
      const gateEval = gates.evaluateNafnetQualityGates(rawCropped, {
        height: source.height,
        width: source.width,
        inputNchw: inputNchw,
      });
      steps.push({ stage: 'quality_gates', decision: gateEval.decision, gates: gateEval.gates });
```

Адаптер готує вхідний тензор, виконує інференс моделі NAFNet-GoPro-width32 і обрізає результат до початкового розміру. Перед публікацією зображення сирий тензор перевіряється функцією `evaluateNafnetQualityGates`. Метод призначений для рухового розмиття; інтерфейс окремо зазначає, що модель не призначена для розфокусу.

### Лістинг A.17 — Перевірка розміру результату AI Deblurring

Файл: `core/methods/nafnet-deblur.js` (рядки 280–284)

```javascript
    const image = result.image;
    if (!image || image.width !== frame.width || image.height !== frame.height) {
      report(meta);
      throw nafError('NAFNET_INVALID_OUTPUT', 'AI Deblurring output must match the source dimensions.');
    }
```

Після успішного завершення Worker метод перевіряє, що ширина і висота результату збігаються з розмірами джерела. Якщо числові перевірки відхиляють результат, зображення не публікується.

### Лістинг A.18 — Експорт обробленого зображення

Файл: `core/export.js` (рядки 38–60)

```javascript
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
```

Функція `prepareExportCanvas` готує полотно для збереження. Для JPEG спочатку виконується заливка білим тлом, оскільки цей формат не зберігає альфа-канал. Далі `exportProcessedImage` формує ім’я файлу та кодує результат у вибраному форматі.

## А.4. Репозиторій вихідного коду

Повний вихідний код проєкту міститься в локальному репозиторії LumaTrace. У файлах `README.md` і `package.json` адресу GitHub-репозиторію не вказано. Локальний репозиторій Git також не має налаштованого віддаленого сховища, тому публічне посилання в цьому додатку не наводиться.
