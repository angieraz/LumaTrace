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
