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
