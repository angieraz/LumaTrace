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
