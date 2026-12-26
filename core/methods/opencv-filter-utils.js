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
