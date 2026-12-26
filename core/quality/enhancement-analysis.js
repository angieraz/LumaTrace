/**
 * LumaTrace — reference-free enhancement change summary (Stage 8.3).
 *
 * Pure text analysis of compareImageQualityMetrics() output.
 * Does not recompute metrics, does not score quality, does not call models.
 *
 * Reporting thresholds suppress tiny estimator jitter. They are NOT universal
 * quality cutoffs and MUST NOT be presented as such.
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

  const VERSION = 1;
  const METHOD_UPSCALE = 'ai-upscale-x4';
  const METHOD_DEBLUR = 'ai-deblur-nafnet-gopro-w32';

  /** Jitter gates for reporting only — not quality grades. */
  const THRESHOLDS = Object.freeze({
    sharpness: Object.freeze({ absMin: 40, relMin: 0.12, absFloorWhenZero: 40 }),
    noiseLevel: Object.freeze({ absMin: 0.35, relMin: 0.15, absFloorWhenZero: 0.35 }),
    contrastRms: Object.freeze({ absMin: 0.012, relMin: 0.1, absFloorWhenZero: 0.012 }),
    dynamicRange: Object.freeze({ absMin: 8, relMin: 0.08, absFloorWhenZero: 8 }),
    clippingPct: Object.freeze({ absMin: 1, warningAbs: 3 }),
  });

  function observation(id, severity, text) {
    return { id: id, severity: severity, text: text };
  }

  function absDiff(entry) {
    if (!entry || !Number.isFinite(entry.absoluteDifference)) return 0;
    return Math.abs(entry.absoluteDifference);
  }

  function isSignificant(entry, spec) {
    if (!entry || entry.direction === 'unchanged' || entry.direction === 'undefined') return false;
    if (entry.comparable === 'no') return false;
    if (entry.original == null || entry.processed == null) return false;
    const abs = absDiff(entry);
    if (entry.original === 0) return abs >= (spec.absFloorWhenZero != null ? spec.absFloorWhenZero : spec.absMin);
    if (abs >= spec.absMin) return true;
    const rel = entry.relativeChange;
    return rel != null && Number.isFinite(rel) && Math.abs(rel) >= spec.relMin;
  }

  function metricAvailable(bundle, path) {
    if (!bundle || !bundle.ok || !bundle.metrics) return false;
    const m = bundle.metrics;
    if (path === 'sharpness') return !!(m.sharpness && m.sharpness.available);
    if (path === 'noiseLevel') return !!(m.noiseLevel && m.noiseLevel.available);
    if (path === 'contrast') return !!(m.contrast && m.contrast.rms && m.contrast.rms.available);
    if (path === 'dynamicRange') return !!(m.dynamicRange && m.dynamicRange.available);
    if (path === 'clipping') return !!(m.clipping && m.clipping.available);
    return true;
  }

  function analyzeSharpness(entry, ctx, origAvail, procAvail) {
    if (!origAvail || !procAvail || !entry || entry.original == null || entry.processed == null) {
      return observation(
        'sharpness',
        'neutral',
        'Показник різкості недоступний або неповний, тому зміну градієнтів не оцінюємо.'
      );
    }
    if (entry.comparable === 'no' || ctx.looksLikeX4) {
      return observation(
        'sharpness',
        'neutral',
        'Різкість непорівнянна: змінилася сітка пікселів. Різницю Tenengrad не інтерпретуємо як зміну деталізації.'
      );
    }
    if (!isSignificant(entry, THRESHOLDS.sharpness)) return null;
    if (entry.direction === 'increased') {
      return observation(
        'sharpness',
        'info',
        'Енергія локальних градієнтів (різкість) зросла. Це можуть бути чіткіші краї, додана текстура або перешарпенінг — не обов’язково краща деталізація.'
      );
    }
    return observation(
      'sharpness',
      'info',
      'Енергія локальних градієнтів (різкість) знизилась. Це може бути згладжування, розмиття або втрата текстури — не обов’язково гірша якість.'
    );
  }

  function analyzeNoise(entry, ctx, origAvail, procAvail) {
    if (!origAvail || !procAvail || !entry || entry.original == null || entry.processed == null) {
      return observation(
        'noiseLevel',
        'neutral',
        'Оцінка шуму недоступна, тому зміну залишку високих частот не описуємо.'
      );
    }
    if (entry.comparable === 'no' || ctx.looksLikeX4) {
      return observation(
        'noiseLevel',
        'neutral',
        'Оцінка шуму непорівнянна між різними роздільностями. Зміну Immerkaer не вважаємо зменшенням чи збільшенням зерна.'
      );
    }
    if (!isSignificant(entry, THRESHOLDS.noiseLevel)) return null;
    if (entry.direction === 'increased') {
      return observation(
        'noiseLevel',
        'info',
        'Оцінка шуму зросла. Це може бути зерно, але текстура й різкість також підвищують цей показник.'
      );
    }
    return observation(
      'noiseLevel',
      'info',
      'Оцінка шуму знизилась. Менше зерна можливе, але це не доводить кращу якість: текстуровані сюжети спотворюють оцінку.'
    );
  }

  function analyzeContrast(entry, ctx) {
    if (!entry || entry.original == null || entry.processed == null) {
      return observation('contrast', 'neutral', 'RMS-контраст недоступний, зміну не описуємо.');
    }
    if (entry.comparable === 'no') {
      return observation('contrast', 'neutral', 'RMS-контраст непорівнянний для цієї пари кадрів.');
    }
    if (!isSignificant(entry, THRESHOLDS.contrastRms)) return null;
    const caution = entry.comparable === 'caution' || ctx.resolutionChanged ? ' Порівняння умовне через різний розмір кадру.' : '';
    if (entry.direction === 'increased') {
      return observation(
        'contrast',
        'info',
        'RMS-контраст зріс. Це не автоматичне покращення: зображення може виглядати жорсткіше.' + caution
      );
    }
    return observation(
      'contrast',
      'info',
      'RMS-контраст знизився. Це не автоматичне погіршення: можливе згладжування тонів або м’якіша градація.' + caution
    );
  }

  function analyzeDynamicRange(entry, ctx) {
    if (!entry || entry.original == null || entry.processed == null) {
      return observation(
        'dynamicRange',
        'neutral',
        'Стійкий діапазон яскравості (p5–p95) недоступний.'
      );
    }
    if (entry.comparable === 'no') {
      return observation('dynamicRange', 'neutral', 'Діапазон яскравості непорівнянний для цієї пари кадрів.');
    }
    if (!isSignificant(entry, THRESHOLDS.dynamicRange)) return null;
    const caution = entry.comparable === 'caution' || ctx.resolutionChanged ? ' Порівняння умовне через різний розмір кадру.' : '';
    if (entry.direction === 'increased') {
      return observation(
        'dynamicRange',
        'info',
        'Стійкий діапазон яскравості (p5–p95) розширився. Більший інтервал не означає краще зображення.' + caution
      );
    }
    return observation(
      'dynamicRange',
      'info',
      'Стійкий діапазон яскравості (p5–p95) звузився. Вужчий інтервал не означає гірше зображення.' + caution
    );
  }

  function analyzeClippingSide(entry, kind) {
    if (!entry || entry.original == null || entry.processed == null || entry.comparable === 'no') {
      return null;
    }
    const abs = absDiff(entry);
    if (abs < THRESHOLDS.clippingPct.absMin) return null;
    const label = kind === 'black' ? 'майже чорних пікселів (тіні)' : 'майже білих пікселів (світла)';
    if (entry.direction === 'increased') {
      const strong = abs >= THRESHOLDS.clippingPct.warningAbs;
      return observation(
        kind === 'black' ? 'clippingBlack' : 'clippingWhite',
        'warning',
        'Частка ' +
          label +
          ' зросла' +
          (strong ? ' помітно' : '') +
          ' — можлива втрата тональних деталей.'
      );
    }
    return observation(
      kind === 'black' ? 'clippingBlack' : 'clippingWhite',
      'info',
      'Частка ' + label + ' зменшилась. Це контекстна зміна, не оцінка якості.'
    );
  }

  function analyzeResolution(cmp, ctx) {
    const dim = cmp.comparison && cmp.comparison.dimensions;
    if (!dim) return null;
    if (ctx.looksLikeX4 || (dim.looksLikeUpscaleX4 && dim.scaleX === 4)) {
      return observation(
        'resolution',
        'info',
        'Роздільність збільшено в 4 рази по кожній стороні (пікселів ×16), як у AI Upscale ×4.'
      );
    }
    if (dim.changed) {
      return observation(
        'resolution',
        'info',
        'Розмір кадру змінився: ' +
          dim.original.width +
          ' × ' +
          dim.original.height +
          ' → ' +
          dim.processed.width +
          ' × ' +
          dim.processed.height +
          ' px.'
      );
    }
    return null;
  }

  function buildSummary(observations, ctx) {
    const parts = [];
    if (ctx.looksLikeX4) {
      parts.push(
        'Кадр збільшено ×4. Різкість і шум між різними сітками не порівнюємо; відсікання можна зіставити.'
      );
    }
    if (ctx.methodId === METHOD_DEBLUR) {
      parts.push('Числові показники не доводять успішного відновлення саме рухового розмиття.');
    }
    const warnings = observations.filter(function (o) {
      return o.severity === 'warning';
    });
    const infos = observations.filter(function (o) {
      return o.severity === 'info' && o.id !== 'resolution';
    });
    if (warnings.length) {
      parts.push('Є застереження щодо відсікання тонів (можлива втрата деталей).');
    } else if (!infos.length && !ctx.looksLikeX4) {
      parts.push('Істотних змін діагностичних показників не виявлено.');
    } else if (infos.length) {
      parts.push('Зафіксовано зміни окремих характеристик без оцінки «краще» чи «гірше».');
    }
    parts.push('Це не універсальна оцінка якості зображення.');
    return parts.join(' ');
  }

  /**
   * @param {object} comparisonResult  output of compareImageQualityMetrics
   * @param {{methodId?:string, displayName?:string}} [options]
   */
  function analyzeEnhancementComparison(comparisonResult, options) {
    const opts = options || {};
    const methodId = typeof opts.methodId === 'string' ? opts.methodId : '';

    if (!comparisonResult || comparisonResult.ok === false || !comparisonResult.comparison) {
      return {
        ok: false,
        version: VERSION,
        isQualityScore: false,
        code: (comparisonResult && comparisonResult.code) || 'INVALID_COMPARISON',
        message:
          (comparisonResult && comparisonResult.message) ||
          'Немає порівняння показників для аналізу.',
        observations: [],
        warnings: [],
        summary: 'Автоматичний аналіз недоступний: немає успішного порівняння показників.',
        context: { methodId: methodId, looksLikeX4: false, resolutionChanged: false },
      };
    }

    const cmp = comparisonResult;
    const looksLikeX4 = !!(
      (cmp.comparison.dimensions && cmp.comparison.dimensions.looksLikeUpscaleX4) ||
      methodId === METHOD_UPSCALE
    );
    const ctx = {
      methodId: methodId,
      looksLikeX4: looksLikeX4,
      resolutionChanged: !!cmp.resolutionChanged,
    };

    const origAvailSharp = metricAvailable(cmp.original, 'sharpness');
    const procAvailSharp = metricAvailable(cmp.processed, 'sharpness');
    const origAvailNoise = metricAvailable(cmp.original, 'noiseLevel');
    const procAvailNoise = metricAvailable(cmp.processed, 'noiseLevel');

    const observations = [];
    const resObs = analyzeResolution(cmp, ctx);
    if (resObs) observations.push(resObs);

    const sharp = analyzeSharpness(cmp.comparison.sharpness, ctx, origAvailSharp, procAvailSharp);
    if (sharp) observations.push(sharp);
    const noise = analyzeNoise(cmp.comparison.noiseLevel, ctx, origAvailNoise, procAvailNoise);
    if (noise) observations.push(noise);
    const contrast = analyzeContrast(cmp.comparison.contrastRms, ctx);
    if (contrast) observations.push(contrast);
    const range = analyzeDynamicRange(cmp.comparison.dynamicRange, ctx);
    if (range) observations.push(range);

    if (metricAvailable(cmp.original, 'clipping') && metricAvailable(cmp.processed, 'clipping')) {
      const black = analyzeClippingSide(cmp.comparison.clippingBlack, 'black');
      const white = analyzeClippingSide(cmp.comparison.clippingWhite, 'white');
      if (black) observations.push(black);
      if (white) observations.push(white);
    } else {
      observations.push(
        observation('clipping', 'neutral', 'Показник відсікання недоступний, тональні краї не описуємо.')
      );
    }

    if (methodId === METHOD_DEBLUR) {
      observations.push(
        observation(
          'deblur',
          'neutral',
          'Для AI Deblurring ці числа описують лише виміряні зміни. Вони не підтверджують відновлення рухового розмиття.'
        )
      );
    }

    const warnings = observations.filter(function (o) {
      return o.severity === 'warning';
    });

    return {
      ok: true,
      version: VERSION,
      isQualityScore: false,
      code: null,
      message: null,
      observations: observations,
      warnings: warnings,
      summary: buildSummary(observations, ctx),
      context: ctx,
      thresholds: THRESHOLDS,
    };
  }

  return {
    IMAGE_ENHANCEMENT_ANALYSIS_VERSION: VERSION,
    IMAGE_ENHANCEMENT_ANALYSIS_THRESHOLDS: THRESHOLDS,
    analyzeEnhancementComparison: analyzeEnhancementComparison,
  };
});
