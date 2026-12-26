/**
 * LumaTrace — reference-free image-quality diagnostics (Stage 8.1).
 *
 * Evaluates a single ImageFrame, or original vs processed, without a reference photograph.
 * These are objective indicators (sharpness energy, estimated residual, contrast, range,
 * clipping, size). They are NOT a universal perceptual quality score and MUST NOT be
 * averaged into one.
 *
 * Dependencies: image-frame.js (getFramePixels), metric-utils.js.
 * No OpenCV, no ONNX, no network. Pixel buffers are read-only.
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

  const VERSION = 1;
  const IMMERKAER_SCALE = Math.sqrt(Math.PI / 2) / 6;

  function LT() {
    return root.LumaTrace || {};
  }

  function now() {
    return root.performance && root.performance.now ? root.performance.now() : Date.now();
  }

  function fail(code, message) {
    return {
      ok: false,
      code: code,
      message: message,
      metrics: null,
      coverage: null,
      meta: { version: VERSION, referenceFree: true, isQualityScore: false },
    };
  }

  function readPixels(frame) {
    const api = LT();
    if (!frame || typeof frame !== 'object') {
      return fail('INVALID_FRAME', 'An ImageFrame is required.');
    }
    const width = frame.width;
    const height = frame.height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      return fail('INVALID_FRAME', 'ImageFrame width and height must be positive integers.');
    }
    if (typeof api.getFramePixels !== 'function') {
      return fail('DEPENDENCY_MISSING', 'getFramePixels is unavailable. Load image-frame.js first.');
    }
    let pixels;
    try {
      pixels = api.getFramePixels(frame);
    } catch (err) {
      return fail('INVALID_FRAME', (err && err.message) || String(err));
    }
    if (!pixels || !pixels.data) {
      return fail('INVALID_FRAME', 'ImageFrame has no pixel data.');
    }
    const expected = width * height * 4;
    if (pixels.data.length !== expected) {
      return fail('INVALID_FRAME', 'Pixel buffer size does not match frame dimensions.');
    }
    return { ok: true, width: width, height: height, data: pixels.data };
  }

  function emptyPhotometric(reason) {
    return {
      sharpness: {
        id: 'sharpness',
        method: 'Tenengrad',
        value: null,
        available: false,
        unit: 'mean squared Sobel magnitude on 8-bit luma',
        sampleCount: 0,
        notes: reason,
      },
      noiseLevel: {
        id: 'noiseLevel',
        method: 'Immerkaer1996',
        value: null,
        available: false,
        unit: 'estimated Gaussian σ on 8-bit luma',
        sampleCount: 0,
        notes: reason,
      },
      contrast: {
        rms: { value: null, available: false, unit: 'RMS of luma in [0, 1]', notes: reason },
        percentile: {
          value: null,
          available: false,
          unit: '(p95 − p5) / 255',
          notes: reason,
        },
      },
      dynamicRange: {
        span: null,
        available: false,
        unit: '8-bit luma',
        pLow: null,
        pHigh: null,
        min: null,
        max: null,
        mean: null,
        notes: reason,
      },
      clipping: {
        nearBlackPct: null,
        nearWhitePct: null,
        nearBlackCount: 0,
        nearWhiteCount: 0,
        available: false,
        notes: reason,
      },
    };
  }

  function scanOpaque(data, width, height, clip) {
    const hist = new Uint32Array(256);
    let opaque = 0;
    let transparent = 0;
    let sum = 0;
    let sum2 = 0;
    let black = 0;
    let white = 0;
    let grayscale = true;
    let minY = Infinity;
    let maxY = -Infinity;
    const n = width * height;
    const utils = LT();

    for (let p = 0, i = 0; p < n; p += 1, i += 4) {
      if (utils.isTransparentAlpha(data[i + 3])) {
        transparent += 1;
        continue;
      }
      opaque += 1;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r !== g || r !== b) grayscale = false;
      const y = utils.lumaFromRgb(r, g, b);
      sum += y;
      sum2 += y * y;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const bin = y <= 0 ? 0 : y >= 255 ? 255 : Math.round(y);
      hist[bin] += 1;
      if (y <= clip.nearBlackMax) black += 1;
      if (y >= clip.nearWhiteMin) white += 1;
    }

    return {
      hist: hist,
      opaque: opaque,
      transparent: transparent,
      sum: sum,
      sum2: sum2,
      black: black,
      white: white,
      grayscale: opaque > 0 ? grayscale : false,
      minY: opaque > 0 ? minY : null,
      maxY: opaque > 0 ? maxY : null,
    };
  }

  function scanNeighborhood(data, width, height) {
    const utils = LT();
    let tenengradSum = 0;
    let immerkaerSum = 0;
    let count = 0;
    if (width < 3 || height < 3) {
      return { tenengradSum: 0, immerkaerSum: 0, count: 0 };
    }
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        if (!utils.neighborhoodOpaque(data, width, x, y)) continue;
        tenengradSum += utils.tenengradAt(data, width, x, y);
        immerkaerSum += utils.immerkaerAbsAt(data, width, x, y);
        count += 1;
      }
    }
    return { tenengradSum: tenengradSum, immerkaerSum: immerkaerSum, count: count };
  }

  function computeImageQualityMetrics(frame) {
    const started = now();
    const utils = LT();
    const clip = utils.IMAGE_QUALITY_CLIP_THRESHOLDS;
    const luma = utils.IMAGE_QUALITY_LUMA_WEIGHTS;
    const pLow = utils.IMAGE_QUALITY_PERCENTILE_LOW;
    const pHigh = utils.IMAGE_QUALITY_PERCENTILE_HIGH;
    const read = readPixels(frame);
    if (!read.ok) return read;

    const width = read.width;
    const height = read.height;
    const data = read.data;
    const pixelCount = width * height;
    const scan = scanOpaque(data, width, height, clip);
    const dimensions = {
      width: width,
      height: height,
      pixelCount: pixelCount,
      megapixels: pixelCount / 1e6,
    };

    const coverage = {
      opaquePixelCount: scan.opaque,
      transparentPixelCount: scan.transparent,
      totalPixelCount: pixelCount,
      grayscale: scan.grayscale,
      ignoredTransparent: true,
      transparentRule: 'alpha === 0 is ignored; partial alpha is included',
    };

    const meta = {
      version: VERSION,
      durationMs: 0,
      lumaWeights: luma,
      clipThresholds: clip,
      percentiles: { low: pLow, high: pHigh },
      referenceFree: true,
      isQualityScore: false,
    };

    if (scan.opaque <= 0) {
      const empty = emptyPhotometric('No opaque pixels (all fully transparent or empty coverage).');
      meta.durationMs = now() - started;
      return {
        ok: true,
        code: 'NO_OPAQUE_PIXELS',
        message: 'No opaque pixels to evaluate.',
        metrics: Object.assign({ dimensions: dimensions }, empty),
        coverage: coverage,
        meta: meta,
      };
    }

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
    const hoodReason = sharpnessAvailable
      ? null
      : 'Need a 3×3 fully opaque neighborhood (image too small, or interior pixels transparent).';

    meta.durationMs = now() - started;

    return {
      ok: true,
      code: null,
      message: null,
      metrics: {
        sharpness: {
          id: 'sharpness',
          method: 'Tenengrad',
          value: sharpnessValue,
          available: sharpnessAvailable,
          unit: 'mean squared Sobel magnitude on 8-bit luma',
          sampleCount: hood.count,
          notes:
            hoodReason ||
            'Mean of Gx²+Gy² (3×3 Sobel) on BT.601 luma. Higher means stronger local gradients (edges, texture, or noise) — not a perceptual quality score. A 1-pixel checkerboard can cancel in Sobel (Nyquist).',
        },
        noiseLevel: {
          id: 'noiseLevel',
          method: 'Immerkaer1996',
          value: noiseValue,
          available: sharpnessAvailable,
          unit: 'estimated Gaussian σ on 8-bit luma',
          sampleCount: hood.count,
          notes:
            hoodReason ||
            'Immerkaer (1996) Laplacian estimator. Linear ramps cancel; texture and edges inflate the estimate. Not a count of every high-frequency detail.',
        },
        contrast: {
          rms: {
            value: rms01,
            available: true,
            unit: 'RMS of luma in [0, 1]',
            notes: 'Peli (1990) RMS contrast: std(Y)/255 on opaque pixels. Higher is not automatically better.',
          },
          percentile: {
            value: percentileContrast,
            available: percentileContrast != null,
            unit: '(p95 − p5) / 255',
            pLow: pLow,
            pHigh: pHigh,
            notes: 'Robust span of luma, less sensitive to isolated pixels than min/max.',
          },
        },
        dynamicRange: {
          span: span,
          available: span != null,
          unit: '8-bit luma',
          pLow: p5,
          pHigh: p95,
          p1: p1,
          p99: p99,
          min: scan.minY,
          max: scan.maxY,
          mean: mean,
          notes: 'Primary span is p95−p5. A larger range is not automatically a better image.',
        },
        clipping: {
          nearBlackPct: (100 * scan.black) / scan.opaque,
          nearWhitePct: (100 * scan.white) / scan.opaque,
          nearBlackCount: scan.black,
          nearWhiteCount: scan.white,
          available: true,
          thresholds: clip,
          notes: 'Percent of opaque pixels with luma ≤ 5 (near-black) or ≥ 250 (near-white).',
        },
        dimensions: dimensions,
      },
      coverage: coverage,
      meta: meta,
    };
  }

  function interpretField(id, direction, resolutionChanged) {
    const caution = resolutionChanged
      ? ' Output resolution changed, so treat this delta as diagnostic only — not a like-for-like score.'
      : '';
    if (direction === 'undefined') return 'This indicator could not be compared.' + caution;

    const map = {
      sharpness: {
        increased:
          'Luminance gradient energy increased. This can mean sharper edges, added texture, or oversharpening/noise — not automatically better.',
        decreased:
          'Luminance gradient energy decreased. This can mean blur, smoothing, or loss of texture — not automatically worse.',
        unchanged: 'Luminance gradient energy is unchanged.',
      },
      noiseLevel: {
        increased:
          'Estimated high-frequency residual increased. Often unfavorable, but textured or sharpened images also raise this estimator.',
        decreased:
          'Estimated high-frequency residual decreased. Generally favorable when the scene is not highly textured.',
        unchanged: 'Estimated residual is unchanged.',
      },
      contrastRms: {
        increased:
          'RMS contrast increased. Not automatically better (can look harsh or crush midtones).',
        decreased:
          'RMS contrast decreased. Not automatically worse (can mean flattening or haze, or a gentler grade).',
        unchanged: 'RMS contrast is unchanged.',
      },
      contrastPercentile: {
        increased: 'Percentile luma span increased. Not automatically better.',
        decreased: 'Percentile luma span decreased. Not automatically worse.',
        unchanged: 'Percentile luma span is unchanged.',
      },
      dynamicRange: {
        increased: 'Robust luma range (p95−p5) increased. Not automatically better.',
        decreased: 'Robust luma range (p95−p5) decreased. Not automatically worse.',
        unchanged: 'Robust luma range is unchanged.',
      },
      clippingBlack: {
        increased: 'More near-black pixels. May indicate lost shadow detail.',
        decreased: 'Fewer near-black pixels.',
        unchanged: 'Near-black clipping is unchanged.',
      },
      clippingWhite: {
        increased: 'More near-white pixels. May indicate lost highlight detail.',
        decreased: 'Fewer near-white pixels.',
        unchanged: 'Near-white clipping is unchanged.',
      },
    };
    const row = map[id];
    if (!row) return '';
    return (row[direction] || '') + caution;
  }

  function deltaEntry(originalValue, processedValue, options) {
    const opts = options || {};
    const comparable = opts.comparable || 'yes';
    const change = LT().relativeChange(originalValue, processedValue);
    const resolutionChanged = !!opts.resolutionChanged;
    const comparableNow =
      originalValue == null || processedValue == null
        ? 'no'
        : resolutionChanged && opts.crossResolution === 'no'
          ? 'no'
          : resolutionChanged && opts.crossResolution === 'caution'
            ? 'caution'
            : comparable;
    return {
      original: originalValue,
      processed: processedValue,
      absoluteDifference: change.absoluteDifference,
      relativeChange: change.relativeChange,
      direction: change.direction,
      comparable: comparableNow,
      interpretation: interpretField(opts.id, change.direction, comparableNow !== 'yes'),
    };
  }

  function compareImageQualityMetrics(originalFrame, processedFrame) {
    const original = computeImageQualityMetrics(originalFrame);
    if (!original.ok) {
      return {
        ok: false,
        code: original.code,
        message: 'Original: ' + original.message,
        original: original,
        processed: null,
        comparison: null,
      };
    }
    const processed = computeImageQualityMetrics(processedFrame);
    if (!processed.ok) {
      return {
        ok: false,
        code: processed.code,
        message: 'Processed: ' + processed.message,
        original: original,
        processed: processed,
        comparison: null,
      };
    }

    const ow = original.metrics.dimensions.width;
    const oh = original.metrics.dimensions.height;
    const pw = processed.metrics.dimensions.width;
    const ph = processed.metrics.dimensions.height;
    const opx = original.metrics.dimensions.pixelCount;
    const ppx = processed.metrics.dimensions.pixelCount;
    const resolutionChanged = ow !== pw || oh !== ph;
    const scaleX = ow ? pw / ow : null;
    const scaleY = oh ? ph / oh : null;
    const pixelCountRatio = opx ? ppx / opx : null;
    const looksLikeX4 =
      scaleX != null && scaleY != null && Math.abs(scaleX - 4) < 1e-9 && Math.abs(scaleY - 4) < 1e-9;

    const notes = [
      'These indicators are not a universal quality score. An increase is not always an improvement.',
    ];
    if (resolutionChanged) {
      notes.push(
        'Output dimensions differ from the original. Sharpness (Tenengrad) and Immerkaer noise live on the pixel grid and are not directly comparable across resolutions. Clipping percentages remain comparable. RMS contrast and percentile range are only weakly comparable.'
      );
    }
    if (looksLikeX4) {
      notes.push(
        'Pixel count increased 16× (scale 4 on each side), consistent with AI Upscale ×4. Prefer clipping and dimension fields for before/after; treat gradient and noise deltas as diagnostic only.'
      );
    }

    const resFlag = { resolutionChanged: resolutionChanged };

    return {
      ok: true,
      code: null,
      message: null,
      original: original,
      processed: processed,
      comparison: {
        sharpness: deltaEntry(original.metrics.sharpness.value, processed.metrics.sharpness.value, {
          id: 'sharpness',
          crossResolution: 'no',
          resolutionChanged: resolutionChanged,
        }),
        noiseLevel: deltaEntry(original.metrics.noiseLevel.value, processed.metrics.noiseLevel.value, {
          id: 'noiseLevel',
          crossResolution: 'no',
          resolutionChanged: resolutionChanged,
        }),
        contrastRms: deltaEntry(original.metrics.contrast.rms.value, processed.metrics.contrast.rms.value, {
          id: 'contrastRms',
          crossResolution: 'caution',
          resolutionChanged: resolutionChanged,
        }),
        contrastPercentile: deltaEntry(
          original.metrics.contrast.percentile.value,
          processed.metrics.contrast.percentile.value,
          { id: 'contrastPercentile', crossResolution: 'caution', resolutionChanged: resolutionChanged }
        ),
        dynamicRange: deltaEntry(original.metrics.dynamicRange.span, processed.metrics.dynamicRange.span, {
          id: 'dynamicRange',
          crossResolution: 'caution',
          resolutionChanged: resolutionChanged,
        }),
        clippingBlack: deltaEntry(
          original.metrics.clipping.nearBlackPct,
          processed.metrics.clipping.nearBlackPct,
          { id: 'clippingBlack', crossResolution: 'yes', resolutionChanged: resolutionChanged }
        ),
        clippingWhite: deltaEntry(
          original.metrics.clipping.nearWhitePct,
          processed.metrics.clipping.nearWhitePct,
          { id: 'clippingWhite', crossResolution: 'yes', resolutionChanged: resolutionChanged }
        ),
        dimensions: {
          original: original.metrics.dimensions,
          processed: processed.metrics.dimensions,
          changed: resolutionChanged,
          scaleX: scaleX,
          scaleY: scaleY,
          pixelCountRatio: pixelCountRatio,
          looksLikeUpscaleX4: looksLikeX4,
          comparable: 'yes',
          interpretation: resolutionChanged
            ? 'Spatial size changed. Pixel-grid metrics (sharpness, noise) are not like-for-like.'
            : 'Spatial size is unchanged.',
        },
      },
      resolutionChanged: resolutionChanged,
      notes: notes,
      meta: Object.assign({ version: VERSION, referenceFree: true, isQualityScore: false }, resFlag),
    };
  }

  return {
    IMAGE_QUALITY_METRICS_VERSION: VERSION,
    computeImageQualityMetrics: computeImageQualityMetrics,
    compareImageQualityMetrics: compareImageQualityMetrics,
  };
});
