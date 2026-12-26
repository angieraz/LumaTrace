/**
 * LumaTrace — UI wiring.
 * Image analysis / enhancement engine / export live in ../core modules.
 */
(function () {
  'use strict';

  const LT = window.LumaTrace;
  if (!LT) {
    console.error('LumaTrace core modules failed to load.');
    return;
  }

  const engine = LT.getDefaultEngine ? LT.getDefaultEngine() : null;
  if (!engine) {
    console.error('LumaTrace enhancement engine failed to initialize.');
    return;
  }

  const $ = (id) => document.getElementById(id);

  const AI_UPSCALE_ID = 'ai-upscale-x4';
  const AI_DEBLUR_ID = 'ai-deblur-nafnet-gopro-w32';
  const AI_SOFT_WARN_PIXELS = 256 * 1024; // 0.25 MP
  /** Benchmark-informed UI tiers (Stage 5.5E); not guaranteed runtimes. */
  const AI_DEBLUR_WARN_NORMAL_SIDE = 384;
  const AI_DEBLUR_WARN_SLOW_SIDE = 512;
  const AI_DEBLUR_WARN_VERY_SLOW_SIDE = 768;

  const state = {
    original: null,
    processed: null,
    selectedMethod: 'auto',
    imageName: 'image',
    lastMetrics: null,
    processing: false,
    lastResult: null,
    statusMode: 'idle',
  };

  const urlTracker = LT.createUrlTracker();
  let processedPreviewUrl = null;
  /** Bumped on clear/replace/new apply to discard stale async results. */
  let processGeneration = 0;
  /** AbortController for the in-flight AI Upscale request (engine AbortSignal). */
  let aiAbortController = null;
  /** Separate AbortController for AI Deblurring (never shared with Upscale). */
  let aiDeblurAbortController = null;
  /** Bumped to drop stale quality-metric jobs after clear / replace / new apply. */
  let qualityMetricsJob = 0;
  let qualityMetricsTimer = null;
  let qualityMetricsComparison = null;
  let qualityMetricsStatus = 'idle';
  let qualityAnalysis = null;

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  function setAppStatus(mode, text) {
    state.statusMode = mode || 'idle';
    const status = $('app-status');
    const label = $('status-text');
    if (label) label.textContent = text || 'Локальна обробка';
    if (!status) return;
    status.classList.remove('is-busy', 'is-error', 'is-ready');
    if (mode === 'loading' || mode === 'processing') status.classList.add('is-busy');
    else if (mode === 'error') status.classList.add('is-error');
    else status.classList.add('is-ready');
  }

  function setProcessingUi(busy, label) {
    const applyBtn = $('apply-method');
    const autoBtn = $('auto-btn');
    const cancelUpscale = $('cancel-ai-upscale');
    const cancelDeblur = $('cancel-ai-deblur');
    if (applyBtn) {
      applyBtn.disabled = !!busy;
      applyBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
      if (label) applyBtn.textContent = label;
      else if (!busy) applyBtn.textContent = 'Застосувати метод';
    }
    if (autoBtn) autoBtn.disabled = !!busy;
    if (cancelUpscale) {
      const canCancel = !!busy && state.selectedMethod === AI_UPSCALE_ID && !!aiAbortController;
      cancelUpscale.disabled = !canCancel;
    }
    if (cancelDeblur) {
      const canCancel = !!busy && state.selectedMethod === AI_DEBLUR_ID && !!aiDeblurAbortController;
      cancelDeblur.disabled = !canCancel;
    }
  }

  function getAiUpscaleLimits() {
    const limits = LT.AI_UPSCALE_LIMITS || {};
    return {
      maxInputSide: limits.maxInputSide || 2048,
      maxInputPixels: limits.maxInputPixels || 1024 * 1024,
    };
  }

  /** Size gate used before starting AI Upscale (never resizes the source). */
  function assessAiUpscaleInput(width, height) {
    const limits = getAiUpscaleLimits();
    const w = width | 0;
    const h = height | 0;
    const pixels = w * h;
    const outW = w * 4;
    const outH = h * 4;
    const megapixels = pixels / 1e6;
    if (!w || !h) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Немає валідних розмірів зображення.', width: w, height: h, outW, outH, megapixels, warn: false };
    }
    if (w > limits.maxInputSide || h > limits.maxInputSide) {
      return {
        ok: false,
        code: 'INPUT_TOO_LARGE',
        message:
          'AI Upscale ×4 підтримує зображення до ' +
          limits.maxInputSide +
          ' px на сторону. Поточне: ' +
          w +
          ' × ' +
          h +
          ' px.',
        width: w,
        height: h,
        outW,
        outH,
        megapixels,
        warn: false,
      };
    }
    if (pixels > limits.maxInputPixels) {
      return {
        ok: false,
        code: 'INPUT_TOO_LARGE',
        message:
          'AI Upscale ×4 обмежено 1 мегапікселем на вході (' +
          limits.maxInputPixels +
          ' px). Поточне: ' +
          w +
          ' × ' +
          h +
          ' (' +
          megapixels.toFixed(2) +
          ' Мп).',
        width: w,
        height: h,
        outW,
        outH,
        megapixels,
        warn: false,
      };
    }
    return {
      ok: true,
      code: null,
      message: w + ' × ' + h + ' → ' + outW + ' × ' + outH + ' px',
      width: w,
      height: h,
      outW,
      outH,
      megapixels,
      warn: pixels >= AI_SOFT_WARN_PIXELS,
    };
  }

  function updateAiUpscalePanel() {
    const sizeEl = $('ai-upscale-size');
    const warnEl = $('ai-upscale-warning');
    if (!sizeEl || !warnEl) return;
    if (!state.original) {
      sizeEl.textContent = 'Завантажте зображення, щоб побачити очікуваний розмір результату.';
      warnEl.classList.add('hidden');
      warnEl.textContent = '';
      return;
    }
    const assess = assessAiUpscaleInput(state.original.naturalWidth, state.original.naturalHeight);
    if (!assess.ok) {
      sizeEl.textContent = assess.width + ' × ' + assess.height + ' px — обробку не буде запущено.';
      warnEl.textContent = assess.message;
      warnEl.classList.remove('hidden');
      return;
    }
    sizeEl.textContent =
      'Очікуваний результат: ' +
      assess.width +
      ' × ' +
      assess.height +
      ' → ' +
      assess.outW +
      ' × ' +
      assess.outH +
      ' px (рівно ×4).';
    if (assess.warn) {
      warnEl.textContent =
        'Зображення ' +
        assess.megapixels.toFixed(2) +
        ' Мп. AI Upscale може зайняти десятки секунд або кілька хвилин у браузері.';
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
      warnEl.textContent = '';
    }
  }

  function formatAiProgress(event) {
    const e = event || {};
    if (e.stage === 'initialize') return 'AI Upscale: ініціалізація моделі…';
    if (e.stage === 'tiling') return 'AI Upscale: підготовка фрагментів…';
    if (e.stage === 'alpha') return 'AI Upscale: канал прозорості…';
    if (e.stage === 'complete') return 'AI Upscale: готово';
    if (e.totalTiles != null && e.completedTiles != null) {
      const pct = e.percent != null ? Math.round(e.percent) : Math.round((100 * e.completedTiles) / Math.max(1, e.totalTiles));
      return 'AI Upscale: оброблено ' + e.completedTiles + ' із ' + e.totalTiles + ' фрагментів (' + pct + '%)';
    }
    if (e.stage === 'inference') return 'AI Upscale: обробка фрагментів…';
    return 'AI Upscale…';
  }

  function showAiProgress(event) {
    const box = $('ai-upscale-progress');
    const text = $('ai-upscale-progress-text');
    const fill = $('ai-upscale-progress-fill');
    if (!box || !text || !fill) return;
    box.classList.remove('hidden');
    text.textContent = formatAiProgress(event);
    if (event && event.percent != null && Number.isFinite(event.percent)) {
      fill.style.width = Math.max(0, Math.min(100, event.percent)) + '%';
    } else if (event && event.stage === 'complete') {
      fill.style.width = '100%';
    } else if (!(event && event.percent != null)) {
      // Stages without a numeric percent keep the previous fill / stay at 0.
      if (event && (event.stage === 'initialize' || event.stage === 'tiling')) fill.style.width = '0%';
    }
  }

  function hideAiProgress() {
    const box = $('ai-upscale-progress');
    const fill = $('ai-upscale-progress-fill');
    const text = $('ai-upscale-progress-text');
    if (box) box.classList.add('hidden');
    if (fill) fill.style.width = '0%';
    if (text) text.textContent = 'AI Upscale…';
  }

  function getAiDeblurLimits() {
    const limits = LT.NAFNET_DEBLUR_LIMITS || {};
    return {
      maxInputSide: limits.maxInputSide || 1024,
      maxInputPixels: limits.maxInputPixels || 1024 * 1024,
    };
  }

  function aiDeblurTimeWarn(width, height) {
    const maxSide = Math.max(width | 0, height | 0);
    if (maxSide <= AI_DEBLUR_WARN_NORMAL_SIDE) {
      return { warn: false, level: 'normal', message: '' };
    }
    if (maxSide < AI_DEBLUR_WARN_SLOW_SIDE) {
      return {
        warn: true,
        level: 'notice',
        message:
          'Розмір ' +
          (width | 0) +
          ' × ' +
          (height | 0) +
          ' px (діапазон 384–512). Обробка може зайняти більше часу. Можна продовжити — автоматичне зменшення вимкнено.',
      };
    }
    if (maxSide <= AI_DEBLUR_WARN_VERY_SLOW_SIDE) {
      return {
        warn: true,
        level: 'slow',
        message:
          'Розмір ' +
          (width | 0) +
          ' × ' +
          (height | 0) +
          ' px (діапазон 512–768). Довга обробка: за бенчмарком може зайняти десятки секунд. Можна продовжити.',
      };
    }
    return {
      warn: true,
      level: 'very-slow',
      message:
        'Розмір ' +
        (width | 0) +
        ' × ' +
        (height | 0) +
        ' px (діапазон 768–1024). Дуже довга обробка: орієнтовно близько 1–2 хвилин або довше. Можна продовжити — скасування доступне під час роботи.',
    };
  }

  /** Size gate used before starting AI Deblurring (never resizes or crops the source). */
  function assessAiDeblurInput(width, height) {
    const limits = getAiDeblurLimits();
    const w = width | 0;
    const h = height | 0;
    const pixels = w * h;
    if (!w || !h) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        message: 'Немає валідних розмірів зображення.',
        width: w,
        height: h,
        megapixels: 0,
        warn: false,
        warnLevel: 'none',
      };
    }
    if (w > limits.maxInputSide || h > limits.maxInputSide) {
      return {
        ok: false,
        code: 'INPUT_TOO_LARGE',
        message:
          'AI Deblurring підтримує зображення до ' +
          limits.maxInputSide +
          ' × ' +
          limits.maxInputSide +
          ' px. Поточне: ' +
          w +
          ' × ' +
          h +
          ' px. Зменште зображення вручну — автоматичне масштабування вимкнено.',
        width: w,
        height: h,
        megapixels: pixels / 1e6,
        warn: false,
        warnLevel: 'none',
      };
    }
    if (pixels > limits.maxInputPixels) {
      return {
        ok: false,
        code: 'INPUT_TOO_LARGE',
        message:
          'AI Deblurring обмежено ' +
          limits.maxInputPixels +
          ' пікселями (' +
          limits.maxInputSide +
          ' × ' +
          limits.maxInputSide +
          '). Поточне: ' +
          w +
          ' × ' +
          h +
          ' px.',
        width: w,
        height: h,
        megapixels: pixels / 1e6,
        warn: false,
        warnLevel: 'none',
      };
    }
    const timeWarn = aiDeblurTimeWarn(w, h);
    return {
      ok: true,
      code: null,
      message:
        'Оригінал: ' +
        w +
        ' × ' +
        h +
        ' px. Очікувана обробка: ' +
        w +
        ' × ' +
        h +
        ' px (без зміни розміру).',
      width: w,
      height: h,
      megapixels: pixels / 1e6,
      warn: timeWarn.warn,
      warnLevel: timeWarn.level,
      warnMessage: timeWarn.message,
    };
  }

  function updateAiDeblurPanel() {
    const sizeEl = $('ai-deblur-size');
    const warnEl = $('ai-deblur-warning');
    if (!sizeEl || !warnEl) return;
    if (!state.original) {
      sizeEl.textContent = 'Завантажте зображення, щоб перевірити сумісність розміру.';
      warnEl.classList.add('hidden');
      warnEl.textContent = '';
      return;
    }
    const assess = assessAiDeblurInput(state.original.naturalWidth, state.original.naturalHeight);
    if (!assess.ok) {
      sizeEl.textContent =
        'Оригінал: ' +
        assess.width +
        ' × ' +
        assess.height +
        ' px. Очікувана обробка: відхилено (ліміт 1024 px на сторону / 1 Мп). Автоматичне масштабування вимкнено.';
      warnEl.textContent = assess.message;
      warnEl.classList.remove('hidden');
      return;
    }
    sizeEl.textContent =
      assess.message +
      ' Модель: NAFNet-GoPro-width32. Максимум 1024 × 1024 px / 1 Мп.';
    if (assess.warn && assess.warnMessage) {
      warnEl.textContent = assess.warnMessage;
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
      warnEl.textContent = '';
    }
  }

  function formatAiDeblurProgress(event) {
    const e = event || {};
    if (e.stage === 'initialize') return 'AI Deblurring: ініціалізація моделі…';
    if (e.stage === 'preprocess') return 'AI Deblurring: підготовка зображення…';
    if (e.stage === 'inference') {
      if (e.percent != null && Number.isFinite(e.percent)) {
        return 'AI Deblurring: інференс… (' + Math.round(e.percent) + '%)';
      }
      return 'AI Deblurring: інференс…';
    }
    if (e.stage === 'complete') return 'AI Deblurring: готово';
    return 'AI Deblurring…';
  }

  function showAiDeblurProgress(event) {
    const box = $('ai-deblur-progress');
    const text = $('ai-deblur-progress-text');
    const fill = $('ai-deblur-progress-fill');
    if (!box || !text || !fill) return;
    box.classList.remove('hidden');
    text.textContent = formatAiDeblurProgress(event);
    if (event && event.percent != null && Number.isFinite(event.percent)) {
      fill.style.width = Math.max(0, Math.min(100, event.percent)) + '%';
    } else if (event && event.stage === 'complete') {
      fill.style.width = '100%';
    } else if (event && (event.stage === 'initialize' || event.stage === 'preprocess')) {
      fill.style.width = event.stage === 'preprocess' ? '5%' : '0%';
    }
  }

  function hideAiDeblurProgress() {
    const box = $('ai-deblur-progress');
    const fill = $('ai-deblur-progress-fill');
    const text = $('ai-deblur-progress-text');
    if (box) box.classList.add('hidden');
    if (fill) fill.style.width = '0%';
    if (text) text.textContent = 'AI Deblurring…';
  }

  function abortAiUpscale() {
    if (!aiAbortController) return;
    try {
      aiAbortController.abort();
    } catch (err) {
      // ignore
    }
    aiAbortController = null;
  }

  function abortAiDeblur() {
    if (!aiDeblurAbortController) return;
    try {
      aiDeblurAbortController.abort();
    } catch (err) {
      // ignore
    }
    aiDeblurAbortController = null;
  }

  function abortAllAiRequests() {
    abortAiUpscale();
    abortAiDeblur();
  }

  function navigate(page) {
    document.querySelectorAll('.page').forEach((p) => {
      p.classList.toggle('active', p.id === 'page-' + page);
    });
    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.page === page);
    });
    $('crumb').textContent = {
      upload: 'Завантаження',
      methods: 'Методи',
      compare: 'Порівняння',
      export: 'Експорт',
    }[page];
  }

  function revokeProcessedPreview() {
    if (processedPreviewUrl) {
      URL.revokeObjectURL(processedPreviewUrl);
      processedPreviewUrl = null;
    }
  }

  function setProcessedPreview(canvas) {
    revokeProcessedPreview();
    canvas.toBlob((blob) => {
      if (!blob || state.processed !== canvas) return;
      processedPreviewUrl = URL.createObjectURL(blob);
      $('export-preview').src = processedPreviewUrl;
      updateCompare();
    }, 'image/png');
  }

  function updateCompare() {
    const orig = state.original ? state.original.src : '';
    const enh = processedPreviewUrl || (state.original ? state.original.src : '');

    ['split-original', 'side-original'].forEach((id) => {
      const el = $(id);
      if (orig) el.src = orig;
      else el.removeAttribute('src');
    });

    ['split-enhanced', 'side-enhanced'].forEach((id) => {
      const el = $(id);
      if (enh) el.src = enh;
      else el.removeAttribute('src');
    });

    if (!state.original) {
      $('split-original').removeAttribute('src');
      $('split-enhanced').removeAttribute('src');
      $('side-original').removeAttribute('src');
      $('side-enhanced').removeAttribute('src');
    }
  }

  function formatQmNumber(value, digits) {
    if (value == null || !Number.isFinite(value)) return null;
    return value.toLocaleString('uk-UA', {
      maximumFractionDigits: digits,
      minimumFractionDigits: 0,
    });
  }

  function formatQmUnavailable() {
    return 'н/д';
  }

  function formatQmChange(entry, digits) {
    if (!entry || entry.direction === 'undefined' || entry.original == null || entry.processed == null) {
      return { text: 'н/д', na: true };
    }
    if (entry.comparable === 'no') {
      return { text: 'непорівнянно', na: true };
    }
    if (entry.direction === 'unchanged' || entry.absoluteDifference === 0) {
      return { text: 'без змін', na: false };
    }
    const sign = entry.absoluteDifference > 0 ? '+' : '';
    const abs = formatQmNumber(entry.absoluteDifference, digits);
    let text = sign + abs;
    if (entry.relativeChange != null && Number.isFinite(entry.relativeChange)) {
      const pct = formatQmNumber(entry.relativeChange * 100, 1);
      text += ' (' + (entry.relativeChange > 0 ? '+' : '') + pct + '%)';
    }
    if (entry.comparable === 'caution') text += ' · умовно';
    return { text: text, na: false };
  }

  function formatQmSharpness(value, available) {
    if (!available || value == null || !Number.isFinite(value)) return formatQmUnavailable();
    return formatQmNumber(value, value >= 100 ? 0 : 1);
  }

  function formatQmNoise(value, available) {
    if (!available || value == null || !Number.isFinite(value)) return formatQmUnavailable();
    return formatQmNumber(value, 2) + ' σ';
  }

  function formatQmContrast(rms) {
    if (rms == null || !Number.isFinite(rms)) return formatQmUnavailable();
    return formatQmNumber(rms, 3) + ' RMS';
  }

  function formatQmRange(metrics) {
    const span = metrics && metrics.dynamicRange;
    if (!span || !span.available || span.span == null) return formatQmUnavailable();
    return (
      'p5–p95: ' +
      formatQmNumber(span.pLow, 0) +
      '–' +
      formatQmNumber(span.pHigh, 0) +
      ' (діапазон ' +
      formatQmNumber(span.span, 0) +
      ')'
    );
  }

  function formatQmClipping(clip) {
    if (!clip || !clip.available) return formatQmUnavailable();
    return (
      'тіні ' +
      formatQmNumber(clip.nearBlackPct, 1) +
      '% · світла ' +
      formatQmNumber(clip.nearWhitePct, 1) +
      '%'
    );
  }

  function formatQmResolution(dim) {
    if (!dim || !dim.width || !dim.height) return formatQmUnavailable();
    return (
      dim.width +
      ' × ' +
      dim.height +
      ' px · ' +
      (dim.pixelCount || dim.width * dim.height).toLocaleString('uk-UA') +
      ' пкс'
    );
  }

  function setQmCell(metricId, col, text, na) {
    const row = document.querySelector('#quality-metrics-body tr[data-metric="' + metricId + '"]');
    if (!row) return;
    const cell = row.querySelector('[data-col="' + col + '"]');
    if (!cell) return;
    cell.textContent = text == null || text === '' ? '—' : text;
    if (col === 'change') cell.classList.toggle('qm-change', true);
    if (col === 'change') cell.classList.toggle('is-na', !!na);
  }

  function setQmStatus(mode, message) {
    qualityMetricsStatus = mode || 'idle';
    const el = $('quality-metrics-status');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('is-loading', mode === 'loading');
    el.classList.toggle('is-error', mode === 'error');
  }

  function resetQualityMetricsUi(message) {
    qualityMetricsJob += 1;
    if (qualityMetricsTimer != null) {
      clearTimeout(qualityMetricsTimer);
      if (typeof cancelIdleCallback === 'function') {
        try {
          cancelIdleCallback(qualityMetricsTimer);
        } catch (err) {
          // ignore
        }
      }
      qualityMetricsTimer = null;
    }
    qualityMetricsComparison = null;
    resetEnhancementAnalysisUi();
    ['sharpness', 'noise', 'contrast', 'dynamic-range', 'clipping', 'resolution'].forEach((id) => {
      setQmCell(id, 'original', '—');
      setQmCell(id, 'enhanced', '—');
      setQmCell(id, 'change', '—', true);
    });
    const banner = $('quality-metrics-banner');
    if (banner) {
      banner.classList.add('hidden');
      banner.textContent = '';
    }
    const foot = $('quality-metrics-footnote');
    if (foot) foot.textContent = 'Немає єдиної оцінки якості. Усі поля — окремі індикатори.';
    setQmStatus(
      'idle',
      message || 'Застосуйте метод, щоб порівняти показники оригіналу та результату.'
    );
  }

  function renderQualityMetrics(cmp) {
    const o = cmp.original.metrics;
    const p = cmp.processed.metrics;
    const c = cmp.comparison;
    setQmCell('sharpness', 'original', formatQmSharpness(o.sharpness.value, o.sharpness.available));
    setQmCell('sharpness', 'enhanced', formatQmSharpness(p.sharpness.value, p.sharpness.available));
    const sharpCh = formatQmChange(c.sharpness, c.sharpness && c.sharpness.processed >= 100 ? 0 : 1);
    setQmCell('sharpness', 'change', sharpCh.text, sharpCh.na);

    setQmCell('noise', 'original', formatQmNoise(o.noiseLevel.value, o.noiseLevel.available));
    setQmCell('noise', 'enhanced', formatQmNoise(p.noiseLevel.value, p.noiseLevel.available));
    const noiseCh = formatQmChange(c.noiseLevel, 2);
    setQmCell('noise', 'change', noiseCh.text, noiseCh.na);

    setQmCell('contrast', 'original', formatQmContrast(o.contrast.rms.value));
    setQmCell('contrast', 'enhanced', formatQmContrast(p.contrast.rms.value));
    const conCh = formatQmChange(c.contrastRms, 3);
    setQmCell('contrast', 'change', conCh.text, conCh.na);

    setQmCell('dynamic-range', 'original', formatQmRange(o));
    setQmCell('dynamic-range', 'enhanced', formatQmRange(p));
    const rangeCh = formatQmChange(c.dynamicRange, 0);
    setQmCell('dynamic-range', 'change', rangeCh.text, rangeCh.na);

    setQmCell('clipping', 'original', formatQmClipping(o.clipping));
    setQmCell('clipping', 'enhanced', formatQmClipping(p.clipping));
    const clipParts = [];
    const blackCh = formatQmChange(c.clippingBlack, 1);
    const whiteCh = formatQmChange(c.clippingWhite, 1);
    clipParts.push('тіні: ' + blackCh.text);
    clipParts.push('світла: ' + whiteCh.text);
    setQmCell('clipping', 'change', clipParts.join(' · '), blackCh.na && whiteCh.na);

    setQmCell('resolution', 'original', formatQmResolution(o.dimensions));
    setQmCell('resolution', 'enhanced', formatQmResolution(p.dimensions));
    let resChange = 'без змін';
    let resNa = false;
    if (c.dimensions.looksLikeUpscaleX4) {
      resChange = 'збільшення ×4 · пікселів ×16';
    } else if (c.dimensions.changed) {
      resChange =
        'масштаб ' +
        formatQmNumber(c.dimensions.scaleX, 2) +
        ' × ' +
        formatQmNumber(c.dimensions.scaleY, 2);
    }
    setQmCell('resolution', 'change', resChange, resNa);

    const banner = $('quality-metrics-banner');
    if (banner) {
      if (c.dimensions.looksLikeUpscaleX4) {
        banner.textContent =
          'AI Upscale ×4: роздільність змінено в 4 рази. Різкість і рівень шуму непорівнянні між різними сітками пікселів. Відсікання можна порівнювати.';
        banner.classList.remove('hidden');
      } else if (cmp.resolutionChanged) {
        banner.textContent =
          'Розмір кадру змінився. Різкість і шум прив’язані до сітки пікселів і непорівнянні напряму. Відсікання залишається порівнянним.';
        banner.classList.remove('hidden');
      } else {
        banner.textContent = '';
        banner.classList.add('hidden');
      }
    }
    const foot = $('quality-metrics-footnote');
    if (foot) {
      foot.textContent =
        'Це діагностичні індикатори, не універсальна оцінка якості. Зростання різкості чи контрасту не означає, що зображення стало кращим.';
    }
    renderEnhancementAnalysis(cmp);
  }

  function resetEnhancementAnalysisUi() {
    qualityAnalysis = null;
    const list = $('enhancement-analysis-list');
    const summary = $('enhancement-analysis-summary');
    const empty = $('enhancement-analysis-empty');
    if (list) list.textContent = '';
    if (summary) {
      summary.textContent = '';
      summary.classList.add('hidden');
    }
    if (empty) {
      empty.textContent = 'Автоматичний аналіз з’явиться після успішного застосування методу.';
      empty.classList.remove('hidden');
    }
  }

  function renderEnhancementAnalysis(cmp) {
    if (typeof LT.analyzeEnhancementComparison !== 'function') {
      resetEnhancementAnalysisUi();
      const empty = $('enhancement-analysis-empty');
      if (empty) empty.textContent = 'Модуль автоматичного аналізу не завантажено.';
      return;
    }
    const methodId =
      (state.lastResult && state.lastResult.meta && state.lastResult.meta.uiMethod) || '';
    const analysis = LT.analyzeEnhancementComparison(cmp, { methodId: methodId });
    qualityAnalysis = analysis;
    const list = $('enhancement-analysis-list');
    const summary = $('enhancement-analysis-summary');
    const empty = $('enhancement-analysis-empty');
    if (!list) return;
    list.textContent = '';
    if (!analysis || !analysis.ok) {
      if (empty) {
        empty.textContent =
          (analysis && analysis.summary) || 'Автоматичний аналіз недоступний: немає успішного порівняння показників.';
        empty.classList.remove('hidden');
      }
      if (summary) {
        summary.textContent = '';
        summary.classList.add('hidden');
      }
      return;
    }
    if (empty) empty.classList.add('hidden');
    (analysis.observations || []).forEach((obs) => {
      const li = document.createElement('li');
      li.className = 'qm-analysis-item' + (obs.severity === 'warning' ? ' is-warning' : '');
      li.setAttribute('data-analysis-id', obs.id);
      li.setAttribute('data-severity', obs.severity);
      li.textContent = obs.text;
      list.appendChild(li);
    });
    if (summary) {
      summary.textContent = analysis.summary || '';
      summary.classList.toggle('hidden', !analysis.summary);
    }
  }

  function scheduleQualityMetrics() {
    const original = state.original;
    const processed = state.processed;
    const lastOk = !!(state.lastResult && state.lastResult.ok && processed);
    if (!original || !lastOk) {
      resetQualityMetricsUi();
      return;
    }

    qualityMetricsJob += 1;
    const job = qualityMetricsJob;
    setQmStatus('loading', 'Обчислення показників якості…');

    const run = () => {
      qualityMetricsTimer = null;
      if (job !== qualityMetricsJob || state.original !== original || state.processed !== processed) {
        return;
      }
      if (typeof LT.compareImageQualityMetrics !== 'function' || typeof LT.createFrameFromSource !== 'function') {
        setQmStatus('error', 'Модуль показників якості не завантажено.');
        qualityMetricsStatus = 'error';
        return;
      }
      try {
        const origFrame = LT.createFrameFromSource(original);
        const procFrame = LT.createFrameFromCanvas
          ? LT.createFrameFromCanvas(processed)
          : LT.createFrameFromSource(processed);
        const cmp = LT.compareImageQualityMetrics(origFrame, procFrame);
        if (job !== qualityMetricsJob || state.original !== original || state.processed !== processed) {
          return;
        }
        if (!cmp || !cmp.ok) {
          qualityMetricsComparison = null;
          setQmStatus('error', (cmp && cmp.message) || 'Не вдалося обчислити показники якості.');
          qualityMetricsStatus = 'error';
          return;
        }
        qualityMetricsComparison = cmp;
        qualityMetricsStatus = 'ready';
        renderQualityMetrics(cmp);
        setQmStatus('ready', 'Показники розраховано локально, без еталонного зображення.');
      } catch (err) {
        if (job !== qualityMetricsJob) return;
        qualityMetricsComparison = null;
        qualityMetricsStatus = 'error';
        setQmStatus('error', (err && err.message) || 'Помилка розрахунку показників якості.');
      }
    };

    if (typeof requestIdleCallback === 'function') {
      qualityMetricsTimer = requestIdleCallback(run, { timeout: 80 });
    } else {
      qualityMetricsTimer = setTimeout(run, 0);
    }
  }

  function readQmRow(metricId) {
    const row = document.querySelector('#quality-metrics-body tr[data-metric="' + metricId + '"]');
    if (!row) return null;
    return {
      original: (row.querySelector('[data-col="original"]') &&
        row.querySelector('[data-col="original"]').textContent.trim()) ||
        '',
      enhanced:
        (row.querySelector('[data-col="enhanced"]') &&
          row.querySelector('[data-col="enhanced"]').textContent.trim()) ||
        '',
      change:
        (row.querySelector('[data-col="change"]') &&
          row.querySelector('[data-col="change"]').textContent.trim()) ||
        '',
    };
  }

  function resetAnalysisUi() {
    ['m-bright', 'm-contrast', 'm-sat'].forEach((id) => {
      $(id).textContent = '—';
    });
    $('rec-title').textContent = 'Очікуємо зображення';
    $('rec-text').textContent =
      'Після завантаження проаналізуємо яскравість, контраст і насиченість.';
    delete $('rec-title').dataset.method;
    state.lastMetrics = null;
  }

  function resetExportUi() {
    revokeProcessedPreview();
    $('export-preview').classList.add('hidden');
    $('export-preview').removeAttribute('src');
    $('export-empty').classList.remove('hidden');
    $('export-status').textContent = 'Не оброблено';
  }

  function invalidatePendingProcessing() {
    abortAllAiRequests();
    processGeneration += 1;
    state.processing = false;
    hideAiProgress();
    hideAiDeblurProgress();
    setProcessingUi(false);
    setAppStatus('idle', 'Локальна обробка');
  }

  function runAnalysis() {
    if (!state.original) {
      toast('Спочатку завантажте фото.');
      return null;
    }

    const { metrics, recommendation } = LT.analyzeImage(state.original);
    state.lastMetrics = metrics;
    $('m-bright').textContent = metrics.brightness + '%';
    $('m-contrast').textContent = metrics.contrast + '%';
    $('m-sat').textContent = metrics.saturation + '%';
    $('rec-title').textContent = recommendation.title;
    $('rec-text').textContent = recommendation.description;
    $('rec-title').dataset.method = recommendation.method;
    return recommendation.method;
  }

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
      state.imageName = LT.stripExtension(file.name);
      state.processed = null;
      revokeProcessedPreview();

      $('source-preview').src = url;
      $('source-preview').classList.remove('hidden');
      $('upload-content').classList.add('hidden');
      $('file-tag').textContent = file.name;
      $('export-name').value = state.imageName || LT.DEFAULT_EXPORT_NAME;
      $('export-status').textContent = 'Очікує обробки';
      $('export-preview').classList.add('hidden');
      $('export-empty').classList.remove('hidden');

      runAnalysis();
      updateAiUpscalePanel();
      updateAiDeblurPanel();
      updateCompare();
      resetQualityMetricsUi('Завантажено нове зображення. Застосуйте метод, щоб оновити показники.');
      toast('Зображення завантажено');
    };
    img.onerror = () => {
      urlTracker.revoke();
      toast('Не вдалося відкрити зображення.');
    };
    img.src = url;
  }

  function clearImage() {
    invalidatePendingProcessing();
    state.original = null;
    state.processed = null;
    state.imageName = 'image';
    state.lastResult = null;
    urlTracker.revoke();
    revokeProcessedPreview();
    $('file-input').value = '';
    $('source-preview').classList.add('hidden');
    $('source-preview').removeAttribute('src');
    $('upload-content').classList.remove('hidden');
    $('file-tag').textContent = 'Файл не вибрано';
    $('export-name').value = LT.DEFAULT_EXPORT_NAME;
    resetAnalysisUi();
    resetExportUi();
    updateAiUpscalePanel();
    updateAiDeblurPanel();
    updateCompare();
    resetQualityMetricsUi();
    // Safe: no active AI request after invalidatePendingProcessing aborted it.
    if (engine && typeof engine.releaseSuperResolution === 'function') {
      try {
        engine.releaseSuperResolution();
      } catch (err) {
        console.warn(err);
      }
    }
    if (engine && typeof engine.releaseNafnetDeblur === 'function') {
      try {
        engine.releaseNafnetDeblur();
      } catch (err) {
        console.warn(err);
      }
    }
  }

  function readBasicSliders() {
    return {
      brightness: +$('brightness').value,
      contrast: +$('contrast').value,
      saturation: +$('saturation').value,
      sharpness: +$('sharpness').value,
    };
  }

  function readClaheParams() {
    return {
      clipLimit: +$('clip-limit').value,
      tileGridSize: +$('tile-grid-size').value,
    };
  }

  function readMedianParams() {
    return { kernelSize: +$('median-kernel').value };
  }

  function readGaussianParams() {
    return {
      kernelSize: +$('gaussian-kernel').value,
      sigma: +$('gaussian-sigma').value,
    };
  }

  function readBilateralParams() {
    return {
      diameter: +$('bilateral-diameter').value,
      sigmaColor: +$('bilateral-sigma-color').value,
      sigmaSpace: +$('bilateral-sigma-space').value,
    };
  }

  function readUnsharpParams() {
    return {
      radius: +$('unsharp-radius').value,
      amount: +$('unsharp-amount').value,
      threshold: +$('unsharp-threshold').value,
    };
  }

  function readMethodParams(methodId) {
    const basic = readBasicSliders();
    if (methodId === 'clahe') return Object.assign({}, basic, readClaheParams());
    if (methodId === 'median-blur') return Object.assign({}, basic, readMedianParams());
    if (methodId === 'gaussian-blur') return Object.assign({}, basic, readGaussianParams());
    if (methodId === 'bilateral-filter') return Object.assign({}, basic, readBilateralParams());
    if (methodId === 'unsharp-mask') return Object.assign({}, basic, readUnsharpParams());
    return basic;
  }

  const CONTROL_PANELS = [
    'basic-controls',
    'clahe-controls',
    'median-controls',
    'gaussian-controls',
    'bilateral-controls',
    'unsharp-controls',
    'ai-upscale-controls',
    'ai-deblur-controls',
  ];

  function syncMethodControls(methodId) {
    const panelFor = {
      clahe: 'clahe-controls',
      'median-blur': 'median-controls',
      'gaussian-blur': 'gaussian-controls',
      'bilateral-filter': 'bilateral-controls',
      'unsharp-mask': 'unsharp-controls',
      'ai-upscale-x4': 'ai-upscale-controls',
      'ai-deblur-nafnet-gopro-w32': 'ai-deblur-controls',
    };
    const activePanel = panelFor[methodId] || 'basic-controls';
    CONTROL_PANELS.forEach((id) => {
      const el = $(id);
      if (el) el.classList.toggle('hidden', id !== activePanel);
    });

    if (methodId === 'clahe') {
      $('clip-limit-val').textContent = $('clip-limit').value;
      $('tile-grid-size-val').textContent = $('tile-grid-size').value;
    } else if (methodId === 'median-blur') {
      $('median-kernel-val').textContent = $('median-kernel').value;
    } else if (methodId === 'gaussian-blur') {
      $('gaussian-kernel-val').textContent = $('gaussian-kernel').value;
      $('gaussian-sigma-val').textContent = $('gaussian-sigma').value;
    } else if (methodId === 'bilateral-filter') {
      $('bilateral-diameter-val').textContent = $('bilateral-diameter').value;
      $('bilateral-sigma-color-val').textContent = $('bilateral-sigma-color').value;
      $('bilateral-sigma-space-val').textContent = $('bilateral-sigma-space').value;
    } else if (methodId === 'unsharp-mask') {
      $('unsharp-radius-val').textContent = $('unsharp-radius').value;
      $('unsharp-amount-val').textContent = $('unsharp-amount').value;
      $('unsharp-threshold-val').textContent = $('unsharp-threshold').value;
    } else if (methodId === AI_UPSCALE_ID) {
      updateAiUpscalePanel();
    } else if (methodId === AI_DEBLUR_ID) {
      updateAiDeblurPanel();
    }
  }

  function selectMethod(methodId) {
    if (state.processing && methodId !== state.selectedMethod) {
      // Drop in-flight work so a late result cannot land under a different method UI.
      abortAllAiRequests();
      processGeneration += 1;
      state.processing = false;
      hideAiProgress();
      hideAiDeblurProgress();
      setProcessingUi(false);
      setAppStatus('idle', 'Локальна обробка');
    }
    state.selectedMethod = methodId;
    document.querySelectorAll('.method').forEach((x) => {
      x.classList.toggle('selected', x.dataset.method === methodId);
    });
    syncMethodControls(methodId);
  }

  function resultDurationMs(result) {
    const meta = result && result.meta;
    if (!meta) return null;
    if (Number.isFinite(meta.durationMs) && meta.durationMs >= 0) return meta.durationMs;
    const methodMeta = meta.methodMeta || {};
    const step =
      methodMeta[AI_DEBLUR_ID] || methodMeta[AI_UPSCALE_ID] || methodMeta[meta.uiMethod] || null;
    if (step && Number.isFinite(step.durationMs) && step.durationMs >= 0) return step.durationMs;
    if (step && step.timings && Number.isFinite(step.timings.inferenceMs)) {
      return step.timings.inferenceMs;
    }
    return null;
  }

  function formatDurationMs(ms) {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return '';
    if (ms < 1000) return Math.round(ms) + ' мс';
    const seconds = ms / 1000;
    if (seconds < 60) return (seconds < 10 ? seconds.toFixed(1) : String(Math.round(seconds))) + ' с';
    const minutes = Math.floor(seconds / 60);
    const rem = Math.round(seconds - minutes * 60);
    return minutes + ' хв ' + rem + ' с';
  }

  function finishSuccess(result, activeMethod, generation, sourceRef, successToast) {
    if (generation !== processGeneration || state.original !== sourceRef) {
      return false;
    }
    state.lastResult = result;
    state.processed = result.canvas;
    $('export-preview').classList.remove('hidden');
    $('export-empty').classList.add('hidden');
    const durationLabel = formatDurationMs(resultDurationMs(result));
    $('export-status').textContent =
      'Готово · ' +
      result.canvas.width +
      ' × ' +
      result.canvas.height +
      ' px' +
      (durationLabel ? ' · ' + durationLabel : '');
    setProcessedPreview(result.canvas);
    updateCompare();
    scheduleQualityMetrics();
    toast(
      successToast ||
        'Застосовано: ' +
          (result.meta.displayName || LT.METHOD_NAMES[activeMethod] || activeMethod)
    );
    setAppStatus('idle', 'Локальна обробка');
    return true;
  }

  function finishFailure(message, generation, sourceRef) {
    if (generation !== processGeneration || (sourceRef && state.original !== sourceRef)) {
      return;
    }
    state.lastResult = state.lastResult && state.lastResult.ok ? state.lastResult : null;
    setAppStatus('error', 'Помилка обробки');
    toast(message || 'Помилка під час обробки зображення.');
  }

  async function applyAiUpscale(sourceRef, generation) {
    const width = sourceRef.naturalWidth || sourceRef.width || 0;
    const height = sourceRef.naturalHeight || sourceRef.height || 0;
    const assess = assessAiUpscaleInput(width, height);
    updateAiUpscalePanel();
    if (!assess.ok) {
      finishFailure(assess.message, generation, sourceRef);
      return;
    }

    toast('Очікуваний результат: ' + assess.outW + ' × ' + assess.outH + ' px');
    if (assess.warn) {
      toast(
        'Увага: ' +
          assess.megapixels.toFixed(2) +
          ' Мп — AI Upscale може зайняти багато часу.'
      );
    }

    aiAbortController = new AbortController();
    setProcessingUi(true, 'AI Upscale…');
    showAiProgress({ stage: 'initialize' });
    setAppStatus('processing', 'AI Upscale: ініціалізація моделі…');

    let result;
    try {
      result = await engine.runUiEnhancementAsync({
        source: sourceRef,
        methodId: AI_UPSCALE_ID,
        signal: aiAbortController.signal,
        onProgress: (event) => {
          if (generation !== processGeneration || state.original !== sourceRef) return;
          showAiProgress(event);
          setAppStatus('processing', formatAiProgress(event));
        },
      });
    } finally {
      aiAbortController = null;
    }

    if (generation !== processGeneration || state.original !== sourceRef) {
      return;
    }

    if (!result || !result.ok || !result.canvas) {
      const err = result && result.errors && result.errors[0];
      const code = err && err.code;
      hideAiProgress();
      if (code === 'CANCELLED') {
        // Never promote a partial / cancelled buffer to Compare / Export.
        toast('AI Upscale скасовано');
        setAppStatus('idle', 'Локальна обробка');
        return;
      }
      if (code === 'SUPERSEDED') {
        setAppStatus('idle', 'Локальна обробка');
        return;
      }
      finishFailure((err && err.message) || 'Помилка AI Upscale.', generation, sourceRef);
      return;
    }

    if (result.canvas.width !== assess.outW || result.canvas.height !== assess.outH) {
      hideAiProgress();
      finishFailure(
        'Результат AI Upscale має бути рівно ×4 (' +
          assess.outW +
          ' × ' +
          assess.outH +
          '), отримано ' +
          result.canvas.width +
          ' × ' +
          result.canvas.height +
          '.',
        generation,
        sourceRef
      );
      return;
    }

    showAiProgress({ stage: 'complete', percent: 100, completedTiles: null, totalTiles: null });
    finishSuccess(
      result,
      AI_UPSCALE_ID,
      generation,
      sourceRef,
      'AI Upscale ×4 готово: ' + result.canvas.width + ' × ' + result.canvas.height + ' px'
    );
  }

  function cancelAiUpscale() {
    if (!state.processing || state.selectedMethod !== AI_UPSCALE_ID || !aiAbortController) {
      return false;
    }
    abortAiUpscale();
    setProcessingUi(true, 'Скасування…');
    setAppStatus('processing', 'AI Upscale: скасування…');
    toast('Скасування AI Upscale…');
    return true;
  }

  function aiDeblurQualityRejectMessage() {
    return (
      'Модель не змогла безпечно відновити цю фотографію. ' +
      'Перевірки якості відхилили результат: знімок може містити інший тип розмиття або недостатні ознаки рухового розмиття. ' +
      'Попередній успішний результат збережено. Код: NAFNET_QUALITY_REJECTED. ' +
      'Автоматичний повтор або ослаблення перевірок вимкнено.'
    );
  }

  async function applyAiDeblur(sourceRef, generation) {
    const width = sourceRef.naturalWidth || sourceRef.width || 0;
    const height = sourceRef.naturalHeight || sourceRef.height || 0;
    const assess = assessAiDeblurInput(width, height);
    updateAiDeblurPanel();
    if (!assess.ok) {
      finishFailure(assess.message, generation, sourceRef);
      return;
    }

    toast(assess.message);
    if (assess.warn && assess.warnMessage) {
      toast(assess.warnMessage);
    }

    aiDeblurAbortController = new AbortController();
    setProcessingUi(true, 'AI Deblurring…');
    showAiDeblurProgress({ stage: 'initialize', percent: 0 });
    setAppStatus('processing', 'AI Deblurring: ініціалізація моделі…');

    let result;
    try {
      result = await engine.runUiEnhancementAsync({
        source: sourceRef,
        methodId: AI_DEBLUR_ID,
        signal: aiDeblurAbortController.signal,
        onProgress: (event) => {
          if (generation !== processGeneration || state.original !== sourceRef) return;
          showAiDeblurProgress(event);
          setAppStatus('processing', formatAiDeblurProgress(event));
        },
      });
    } finally {
      aiDeblurAbortController = null;
    }

    if (generation !== processGeneration || state.original !== sourceRef) {
      return;
    }

    if (!result || !result.ok || !result.canvas) {
      const err = result && result.errors && result.errors[0];
      const code = err && err.code;
      hideAiDeblurProgress();
      if (code === 'CANCELLED') {
        toast('AI Deblurring скасовано');
        setAppStatus('idle', 'Локальна обробка');
        return;
      }
      if (code === 'SUPERSEDED') {
        setAppStatus('idle', 'Локальна обробка');
        return;
      }
      if (code === 'NAFNET_QUALITY_REJECTED') {
        // Never publish rejected pixels. finishFailure keeps a prior successful lastResult /
        // Compare / Export canvas; attach gate diagnostics when nothing successful exists yet.
        const priorOk = state.lastResult && state.lastResult.ok ? state.lastResult : null;
        finishFailure(aiDeblurQualityRejectMessage(), generation, sourceRef);
        if (!priorOk && result && result.meta) {
          state.lastResult = {
            ok: false,
            image: null,
            canvas: null,
            errors: result.errors || [],
            meta: result.meta,
            qualityRejected: true,
          };
        } else if (priorOk && result && result.meta) {
          state.lastResult = Object.assign({}, priorOk, { lastQualityRejectMeta: result.meta });
        }
        return;
      }
      finishFailure((err && err.message) || 'Помилка AI Deblurring.', generation, sourceRef);
      return;
    }

    if (result.canvas.width !== assess.width || result.canvas.height !== assess.height) {
      hideAiDeblurProgress();
      finishFailure(
        'Результат AI Deblurring має зберегти розмір оригіналу (' +
          assess.width +
          ' × ' +
          assess.height +
          '), отримано ' +
          result.canvas.width +
          ' × ' +
          result.canvas.height +
          '.',
        generation,
        sourceRef
      );
      return;
    }

    showAiDeblurProgress({ stage: 'complete', percent: 100 });
    const durationLabel = formatDurationMs(resultDurationMs(result));
    finishSuccess(
      result,
      AI_DEBLUR_ID,
      generation,
      sourceRef,
      'AI Deblurring готово: ' +
        result.canvas.width +
        ' × ' +
        result.canvas.height +
        ' px' +
        (durationLabel ? ' · ' + durationLabel : '')
    );
  }

  function cancelAiDeblur() {
    if (!state.processing || state.selectedMethod !== AI_DEBLUR_ID || !aiDeblurAbortController) {
      return false;
    }
    abortAiDeblur();
    setProcessingUi(true, 'Скасування…');
    setAppStatus('processing', 'AI Deblurring: скасування…');
    toast('Скасування AI Deblurring…');
    return true;
  }

  async function applyFilter(method) {
    if (!state.original) {
      toast('Спочатку завантажте фото.');
      return;
    }
    if (state.processing) {
      toast('Зачекайте, триває обробка…');
      return;
    }

    const sourceRef = state.original;
    const generation = ++processGeneration;
    let recommendedMethod = null;
    let activeMethod = method;

    if (activeMethod === 'auto') {
      recommendedMethod = runAnalysis() || 'balanced';
      activeMethod = recommendedMethod;
    }

    // Auto never selects AI Upscale or AI Deblurring; keep them manual-only.
    if (activeMethod === AI_UPSCALE_ID) {
      state.processing = true;
      setProcessingUi(true, 'AI Upscale…');
      try {
        await applyAiUpscale(sourceRef, generation);
      } catch (err) {
        console.error(err);
        finishFailure(
          (err && err.message) || 'Помилка під час обробки зображення.',
          generation,
          sourceRef
        );
      } finally {
        if (generation === processGeneration) {
          state.processing = false;
          hideAiProgress();
          setProcessingUi(false);
          if (state.statusMode === 'loading' || state.statusMode === 'processing') {
            setAppStatus('idle', 'Локальна обробка');
          }
        }
      }
      return;
    }

    if (activeMethod === AI_DEBLUR_ID) {
      state.processing = true;
      setProcessingUi(true, 'AI Deblurring…');
      try {
        await applyAiDeblur(sourceRef, generation);
      } catch (err) {
        console.error(err);
        finishFailure(
          (err && err.message) || 'Помилка під час обробки зображення.',
          generation,
          sourceRef
        );
      } finally {
        if (generation === processGeneration) {
          state.processing = false;
          hideAiDeblurProgress();
          setProcessingUi(false);
          if (state.statusMode === 'loading' || state.statusMode === 'processing') {
            setAppStatus('idle', 'Локальна обробка');
          }
        }
      }
      return;
    }

    const needsOpenCv =
      (LT.isOpenCvMethodId && LT.isOpenCvMethodId(activeMethod)) ||
      activeMethod === 'clahe' ||
      activeMethod === 'median-blur' ||
      activeMethod === 'gaussian-blur' ||
      activeMethod === 'bilateral-filter';
    const sliders = readMethodParams(activeMethod);
    const displayName =
      (LT.METHOD_NAMES && LT.METHOD_NAMES[activeMethod]) || activeMethod;

    state.processing = true;
    setProcessingUi(true, needsOpenCv ? 'Підготовка…' : 'Обробка…');

    try {
      if (needsOpenCv) {
        setAppStatus('loading', 'Завантаження OpenCV…');
        toast('Ініціалізація OpenCV…');
        try {
          await LT.ensureOpenCv({ timeoutMs: 30000 });
        } catch (err) {
          finishFailure(
            (err && err.message) || 'Не вдалося ініціалізувати OpenCV.',
            generation,
            sourceRef
          );
          return;
        }
        if (generation !== processGeneration || state.original !== sourceRef) {
          return;
        }
        setProcessingUi(true, 'Обробка…');
        setAppStatus('processing', 'Обробка: ' + displayName);
        toast('Обробка: ' + displayName);
      } else {
        const planned = LT.planUiEnhancementSteps(activeMethod, sliders, {
          brightness: state.lastMetrics ? state.lastMetrics.brightness : 50,
        });
        const plannedSharp =
          planned[0] && planned[0].params ? planned[0].params.sharpness || 0 : 0;
        const megapixels =
          ((state.original.naturalWidth || 0) * (state.original.naturalHeight || 0)) /
          1e6;
        if (megapixels > 12 && plannedSharp > 0) {
          toast('Велике зображення — різкість може зайняти кілька секунд…');
        } else {
          toast('Обробка…');
        }
        setAppStatus('processing', 'Обробка…');
      }

      // Yield so the loading/processing UI can paint before sync work.
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (generation !== processGeneration || state.original !== sourceRef) {
        return;
      }

      const result = engine.runUiEnhancement({
        source: sourceRef,
        methodId: method === 'auto' ? 'auto' : activeMethod,
        recommendedMethod: recommendedMethod || activeMethod,
        sliders: sliders,
        metrics: state.lastMetrics,
      });

      if (generation !== processGeneration || state.original !== sourceRef) {
        return;
      }

      state.lastResult = result;
      if (!result.ok || !result.canvas) {
        const message =
          (result.errors && result.errors[0] && result.errors[0].message) ||
          'Помилка під час обробки зображення.';
        finishFailure(message, generation, sourceRef);
        return;
      }

      finishSuccess(result, activeMethod, generation, sourceRef);
    } catch (err) {
      console.error(err);
      finishFailure(
        (err && err.message) || 'Помилка під час обробки зображення.',
        generation,
        sourceRef
      );
    } finally {
      if (generation === processGeneration) {
        state.processing = false;
        setProcessingUi(false);
        if (state.statusMode === 'loading' || state.statusMode === 'processing') {
          setAppStatus('idle', 'Локальна обробка');
        }
      }
    }
  }

  // Navigation
  document.querySelectorAll('.nav-btn').forEach((b) => {
    b.addEventListener('click', () => navigate(b.dataset.page));
  });

  // Upload
  $('choose-btn').onclick = () => $('file-input').click();
  $('file-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) loadFile(f);
  });

  const dz = $('dropzone');
  ['dragenter', 'dragover'].forEach((ev) => {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.add('drag');
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.remove('drag');
    });
  });
  dz.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files[0];
    if (f) loadFile(f);
  });

  $('clear-btn').onclick = clearImage;
  $('analyze-btn').onclick = () => {
    if (runAnalysis()) toast('Аналіз завершено');
  };

  // Methods
  document.querySelectorAll('.method').forEach((b) => {
    b.addEventListener('click', () => {
      selectMethod(b.dataset.method);
    });
  });
  syncMethodControls(state.selectedMethod);

  $('apply-method').onclick = () => applyFilter(state.selectedMethod);
  if ($('cancel-ai-upscale')) {
    $('cancel-ai-upscale').onclick = () => cancelAiUpscale();
  }
  if ($('cancel-ai-deblur')) {
    $('cancel-ai-deblur').onclick = () => cancelAiDeblur();
  }
  $('auto-btn').onclick = () => {
    selectMethod('auto');
    applyFilter('auto');
    navigate('compare');
  };

  ['brightness', 'contrast', 'saturation', 'sharpness'].forEach((id) => {
    $(id).addEventListener('input', () => {
      $(id + '-val').textContent = $(id).value;
    });
  });

  $('clip-limit').addEventListener('input', () => {
    $('clip-limit-val').textContent = $('clip-limit').value;
  });
  $('tile-grid-size').addEventListener('input', () => {
    $('tile-grid-size-val').textContent = $('tile-grid-size').value;
  });
  $('median-kernel').addEventListener('input', () => {
    $('median-kernel-val').textContent = $('median-kernel').value;
  });
  $('gaussian-kernel').addEventListener('input', () => {
    $('gaussian-kernel-val').textContent = $('gaussian-kernel').value;
  });
  $('gaussian-sigma').addEventListener('input', () => {
    $('gaussian-sigma-val').textContent = $('gaussian-sigma').value;
  });
  $('bilateral-diameter').addEventListener('input', () => {
    $('bilateral-diameter-val').textContent = $('bilateral-diameter').value;
  });
  $('bilateral-sigma-color').addEventListener('input', () => {
    $('bilateral-sigma-color-val').textContent = $('bilateral-sigma-color').value;
  });
  $('bilateral-sigma-space').addEventListener('input', () => {
    $('bilateral-sigma-space-val').textContent = $('bilateral-sigma-space').value;
  });
  $('unsharp-radius').addEventListener('input', () => {
    $('unsharp-radius-val').textContent = $('unsharp-radius').value;
  });
  $('unsharp-amount').addEventListener('input', () => {
    $('unsharp-amount-val').textContent = $('unsharp-amount').value;
  });
  $('unsharp-threshold').addEventListener('input', () => {
    $('unsharp-threshold-val').textContent = $('unsharp-threshold').value;
  });

  // Compare
  $('compare-range').addEventListener('input', (e) => {
    const v = e.target.value;
    $('compare-overlay').style.clipPath = `inset(0 0 0 ${v}%)`;
    $('compare-line').style.left = v + '%';
    $('compare-knob').style.left = v + '%';
  });

  $('split-mode').onclick = () => {
    $('split-view').classList.remove('hidden');
    $('side-view').classList.add('hidden');
  };
  $('side-mode').onclick = () => {
    $('split-view').classList.add('hidden');
    $('side-view').classList.remove('hidden');
  };

  // Export
  $('quality').oninput = (e) => {
    $('quality-value').textContent = e.target.value;
  };
  $('export-format').onchange = (e) => {
    $('quality-field').classList.toggle('hidden', e.target.value === 'image/png');
  };

  $('download-btn').onclick = async () => {
    if (!state.processed) {
      toast('Спочатку застосуйте метод покращення.');
      return;
    }
    try {
      const mime = $('export-format').value;
      const quality = +$('quality').value / 100;
      const { blob, filename } = await LT.exportProcessedImage(state.processed, {
        mime,
        quality,
        filename: $('export-name').value,
      });
      const a = document.createElement('a');
      const href = URL.createObjectURL(blob);
      a.href = href;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      toast('Експорт готовий');
    } catch (err) {
      console.error(err);
      toast(err.message || 'Не вдалося сформувати файл.');
    }
  };

  setAppStatus('idle', 'Локальна обробка');

  // Expose a small debug surface for browser smoke tests
  window.LumaTraceApp = {
    getState: () => ({
      hasOriginal: !!state.original,
      hasProcessed: !!state.processed,
      selectedMethod: state.selectedMethod,
      imageName: state.imageName,
      lastMetrics: state.lastMetrics,
      width: state.original ? state.original.naturalWidth : 0,
      height: state.original ? state.original.naturalHeight : 0,
      processedWidth: state.processed ? state.processed.width : 0,
      processedHeight: state.processed ? state.processed.height : 0,
      lastResultOk: state.lastResult ? !!state.lastResult.ok : null,
      processing: state.processing,
      statusMode: state.statusMode,
      processGeneration: processGeneration,
      aiAbortActive: !!aiAbortController,
      aiDeblurAbortActive: !!aiDeblurAbortController,
      registeredMethods: engine.listMethods().map((m) => m.id),
      claheParams: {
        clipLimit: +$('clip-limit').value,
        tileGridSize: +$('tile-grid-size').value,
      },
      medianParams: readMedianParams(),
      gaussianParams: readGaussianParams(),
      bilateralParams: readBilateralParams(),
      unsharpParams: readUnsharpParams(),
      basicControlsVisible: !$('basic-controls').classList.contains('hidden'),
      claheControlsVisible: !$('clahe-controls').classList.contains('hidden'),
      medianControlsVisible: !$('median-controls').classList.contains('hidden'),
      gaussianControlsVisible: !$('gaussian-controls').classList.contains('hidden'),
      bilateralControlsVisible: !$('bilateral-controls').classList.contains('hidden'),
      unsharpControlsVisible: !$('unsharp-controls').classList.contains('hidden'),
      aiUpscaleControlsVisible: !$('ai-upscale-controls').classList.contains('hidden'),
      aiDeblurControlsVisible: !$('ai-deblur-controls').classList.contains('hidden'),
      aiProgressVisible: !$('ai-upscale-progress').classList.contains('hidden'),
      aiProgressText: ($('ai-upscale-progress-text') && $('ai-upscale-progress-text').textContent) || '',
      aiSizeText: ($('ai-upscale-size') && $('ai-upscale-size').textContent) || '',
      aiWarningVisible: !$('ai-upscale-warning').classList.contains('hidden'),
      cancelAiEnabled: $('cancel-ai-upscale') ? !$('cancel-ai-upscale').disabled : false,
      aiDeblurProgressVisible: !$('ai-deblur-progress').classList.contains('hidden'),
      aiDeblurProgressText:
        ($('ai-deblur-progress-text') && $('ai-deblur-progress-text').textContent) || '',
      aiDeblurSizeText: ($('ai-deblur-size') && $('ai-deblur-size').textContent) || '',
      aiDeblurWarningVisible: !$('ai-deblur-warning').classList.contains('hidden'),
      cancelAiDeblurEnabled: $('cancel-ai-deblur') ? !$('cancel-ai-deblur').disabled : false,
      toastText: ($('toast') && $('toast').textContent) || '',
      statusText: ($('status-text') && $('status-text').textContent) || '',
      exportStatus: ($('export-status') && $('export-status').textContent) || '',
      lastDurationMs: resultDurationMs(state.lastResult),
      qualityMetricsStatus: qualityMetricsStatus,
      qualityMetricsJob: qualityMetricsJob,
      qualityMetricsReady: qualityMetricsStatus === 'ready',
      qualityLooksLikeX4: !!(
        qualityMetricsComparison &&
        qualityMetricsComparison.comparison &&
        qualityMetricsComparison.comparison.dimensions.looksLikeUpscaleX4
      ),
      qualityResolutionChanged: !!(qualityMetricsComparison && qualityMetricsComparison.resolutionChanged),
      qualitySharpnessComparable:
        qualityMetricsComparison &&
        qualityMetricsComparison.comparison &&
        qualityMetricsComparison.comparison.sharpness.comparable,
      qualityNoiseComparable:
        qualityMetricsComparison &&
        qualityMetricsComparison.comparison &&
        qualityMetricsComparison.comparison.noiseLevel.comparable,
      qualityClippingComparable:
        qualityMetricsComparison &&
        qualityMetricsComparison.comparison &&
        qualityMetricsComparison.comparison.clippingBlack.comparable,
      qualityBanner: ($('quality-metrics-banner') && $('quality-metrics-banner').textContent) || '',
      qualityBannerVisible: !!(
        $('quality-metrics-banner') && !$('quality-metrics-banner').classList.contains('hidden')
      ),
      qualityStatusText: ($('quality-metrics-status') && $('quality-metrics-status').textContent) || '',
      qualityAnalysisOk: !!(qualityAnalysis && qualityAnalysis.ok),
      qualityAnalysisSummary:
        ($('enhancement-analysis-summary') && $('enhancement-analysis-summary').textContent) || '',
      qualityAnalysisText:
        ($('enhancement-analysis-list') && $('enhancement-analysis-list').textContent) || '',
      qualityAnalysisEmptyVisible: !!(
        $('enhancement-analysis-empty') && !$('enhancement-analysis-empty').classList.contains('hidden')
      ),
      qualityAnalysisHasWarning: !!(
        qualityAnalysis &&
        qualityAnalysis.warnings &&
        qualityAnalysis.warnings.length
      ),
      qualityAnalysisIds:
        qualityAnalysis && Array.isArray(qualityAnalysis.observations)
          ? qualityAnalysis.observations.map((o) => o.id)
          : [],
      qualityRows: {
        sharpness: readQmRow('sharpness'),
        noise: readQmRow('noise'),
        contrast: readQmRow('contrast'),
        dynamicRange: readQmRow('dynamic-range'),
        clipping: readQmRow('clipping'),
        resolution: readQmRow('resolution'),
      },
    }),
    getProcessedCanvas: () => state.processed,
    getEngine: () => engine,
    loadFile,
    clearImage,
    runAnalysis,
    applyFilter,
    selectMethod,
    navigate,
    cancelAiUpscale,
    cancelAiDeblur,
    assessAiUpscaleInput,
    assessAiDeblurInput,
    formatAiProgress,
    formatAiDeblurProgress,
    readClaheParams,
    readMedianParams,
    readGaussianParams,
    readBilateralParams,
    readUnsharpParams,
  };
})();
