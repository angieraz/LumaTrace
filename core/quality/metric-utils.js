/**
 * LumaTrace — shared helpers for reference-free image-quality diagnostics (Stage 8.1).
 *
 * Pure numeric utilities. No OpenCV, no ONNX, no I/O. Callers must not mutate pixel buffers.
 *
 * Luma weights match core/analysis.js (ITU-R BT.601) so Auto-planner brightness and these
 * diagnostics speak the same luminance language. They are still separate APIs.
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

  const LUMA_WEIGHTS = Object.freeze({
    r: 0.299,
    g: 0.587,
    b: 0.114,
    standard: 'ITU-R BT.601',
  });

  /** Near-black / near-white cutoffs on 8-bit luma. Applied identically to original and processed. */
  const CLIP_THRESHOLDS = Object.freeze({
    nearBlackMax: 5,
    nearWhiteMin: 250,
    unit: 'luminance-8bit',
  });

  const PERCENTILE_LOW = 5;
  const PERCENTILE_HIGH = 95;

  function lumaFromRgb(r, g, b) {
    return LUMA_WEIGHTS.r * r + LUMA_WEIGHTS.g * g + LUMA_WEIGHTS.b * b;
  }

  function isTransparentAlpha(alpha) {
    return alpha === 0;
  }

  function clampByte(value) {
    if (value <= 0) return 0;
    if (value >= 255) return 255;
    return value;
  }

  function roundTo(value, digits) {
    if (value == null || !Number.isFinite(value)) return value;
    const f = Math.pow(10, digits);
    return Math.round(value * f) / f;
  }

  /**
   * Inverse-CDF percentile from a 256-bin 8-bit histogram.
   * Rank = floor(p/100 * (count-1)), then the smallest bin whose cumulative count exceeds that rank.
   * @param {Uint32Array|number[]} hist length 256
   * @param {number} count total samples in the histogram
   * @param {number} p percentile in [0, 100]
   * @returns {number|null}
   */
  function percentileFromHistogram(hist, count, p) {
    if (!hist || count <= 0 || !Number.isFinite(p)) return null;
    if (p <= 0) {
      for (let i = 0; i < 256; i += 1) if (hist[i]) return i;
      return null;
    }
    if (p >= 100) {
      for (let i = 255; i >= 0; i -= 1) if (hist[i]) return i;
      return null;
    }
    const rank = Math.floor((p / 100) * (count - 1));
    let acc = 0;
    for (let i = 0; i < 256; i += 1) {
      acc += hist[i] || 0;
      if (acc > rank) return i;
    }
    for (let i = 255; i >= 0; i -= 1) if (hist[i]) return i;
    return null;
  }

  /**
   * Relative change (processed - original) / original.
   * Returns null relativeChange when original is 0 and processed is not (division undefined).
   * Both-zero is a defined 0% change.
   */
  function relativeChange(original, processed) {
    if (!Number.isFinite(original) || !Number.isFinite(processed)) {
      return {
        absoluteDifference: null,
        relativeChange: null,
        direction: 'undefined',
      };
    }
    const absoluteDifference = processed - original;
    let direction = 'unchanged';
    if (absoluteDifference > 0) direction = 'increased';
    else if (absoluteDifference < 0) direction = 'decreased';

    if (original === 0) {
      return {
        absoluteDifference: absoluteDifference,
        relativeChange: processed === 0 ? 0 : null,
        direction: direction,
      };
    }
    return {
      absoluteDifference: absoluteDifference,
      relativeChange: absoluteDifference / original,
      direction: direction,
    };
  }

  function pixelIndex(width, x, y) {
    return (y * width + x) * 4;
  }

  function lumaAt(data, width, x, y) {
    const i = pixelIndex(width, x, y);
    return lumaFromRgb(data[i], data[i + 1], data[i + 2]);
  }

  function opaqueAt(data, width, x, y) {
    return !isTransparentAlpha(data[pixelIndex(width, x, y) + 3]);
  }

  function neighborhoodOpaque(data, width, x, y) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (!opaqueAt(data, width, x + dx, y + dy)) return false;
      }
    }
    return true;
  }

  /**
   * Classical Tenengrad energy at an interior pixel: Gx² + Gy² of a 3×3 Sobel on luma.
   */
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
  }

  /**
   * Immerkaer (1996) Laplacian |I*N| at an interior pixel.
   * N = [[1,-2,1],[-2,4,-2],[1,-2,1]]
   */
  function immerkaerAbsAt(data, width, x, y) {
    const a = lumaAt(data, width, x - 1, y - 1);
    const b = lumaAt(data, width, x, y - 1);
    const c = lumaAt(data, width, x + 1, y - 1);
    const d = lumaAt(data, width, x - 1, y);
    const e = lumaAt(data, width, x, y);
    const f = lumaAt(data, width, x + 1, y);
    const g = lumaAt(data, width, x - 1, y + 1);
    const h = lumaAt(data, width, x, y + 1);
    const i = lumaAt(data, width, x + 1, y + 1);
    const conv = a - 2 * b + c - 2 * d + 4 * e - 2 * f + g - 2 * h + i;
    return conv < 0 ? -conv : conv;
  }

  return {
    IMAGE_QUALITY_LUMA_WEIGHTS: LUMA_WEIGHTS,
    IMAGE_QUALITY_CLIP_THRESHOLDS: CLIP_THRESHOLDS,
    IMAGE_QUALITY_PERCENTILE_LOW: PERCENTILE_LOW,
    IMAGE_QUALITY_PERCENTILE_HIGH: PERCENTILE_HIGH,
    lumaFromRgb: lumaFromRgb,
    isTransparentAlpha: isTransparentAlpha,
    clampByte: clampByte,
    roundTo: roundTo,
    percentileFromHistogram: percentileFromHistogram,
    relativeChange: relativeChange,
    pixelIndex: pixelIndex,
    lumaAt: lumaAt,
    opaqueAt: opaqueAt,
    neighborhoodOpaque: neighborhoodOpaque,
    tenengradAt: tenengradAt,
    immerkaerAbsAt: immerkaerAbsAt,
  };
});
