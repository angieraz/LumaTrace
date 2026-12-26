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
