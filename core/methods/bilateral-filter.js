/**
 * LumaTrace — Bilateral Filter denoising (cv.bilateralFilter).
 * Reduces noise while preserving edges better than ordinary Gaussian smoothing.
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

  const BILATERAL_PARAMETERS = Object.freeze({
    diameter: {
      type: 'integer',
      min: 1,
      max: 15,
      default: 5,
      label: 'Diameter (d)',
      description:
        'Pixel neighborhood diameter. Larger values smooth more but cost more CPU. Values ≤0 derive diameter from sigmaSpace.',
    },
    sigmaColor: {
      type: 'number',
      min: 1,
      max: 150,
      default: 50,
      label: 'Color sigma',
      description:
        'Filter sigma in the color space. Larger values mix more dissimilar colors together.',
    },
    sigmaSpace: {
      type: 'number',
      min: 1,
      max: 150,
      default: 50,
      label: 'Space sigma',
      description:
        'Filter sigma in coordinate space. Larger values mean farther pixels influence each other when colors are close.',
    },
  });

  const BILATERAL_DEFAULTS = Object.freeze({
    diameter: 5,
    sigmaColor: 50,
    sigmaSpace: 50,
  });

  function validateBilateralParams(input) {
    const api = LT();
    const src = Object.assign({}, BILATERAL_DEFAULTS, input || {});
    const errors = [];

    const dRaw = Number(src.diameter);
    if (!Number.isFinite(dRaw) || !Number.isInteger(dRaw)) {
      errors.push('diameter must be an integer.');
    } else if (
      dRaw < BILATERAL_PARAMETERS.diameter.min ||
      dRaw > BILATERAL_PARAMETERS.diameter.max
    ) {
      errors.push(
        'diameter must be between ' +
          BILATERAL_PARAMETERS.diameter.min +
          ' and ' +
          BILATERAL_PARAMETERS.diameter.max +
          '.'
      );
    } else if (dRaw <= 0) {
      errors.push('diameter must be positive.');
    }

    const cErr = api.validateFiniteNumber
      ? api.validateFiniteNumber(
          'sigmaColor',
          src.sigmaColor,
          BILATERAL_PARAMETERS.sigmaColor.min,
          BILATERAL_PARAMETERS.sigmaColor.max
        )
      : null;
    if (cErr) errors.push(cErr);

    const sErr = api.validateFiniteNumber
      ? api.validateFiniteNumber(
          'sigmaSpace',
          src.sigmaSpace,
          BILATERAL_PARAMETERS.sigmaSpace.min,
          BILATERAL_PARAMETERS.sigmaSpace.max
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
        diameter: dRaw,
        sigmaColor: Number(src.sigmaColor),
        sigmaSpace: Number(src.sigmaSpace),
      },
    };
  }

  function applyBilateralFilterToFrame(frame, params) {
    const api = LT();
    const validation = validateBilateralParams(params);
    if (!validation.ok) {
      throw new Error(validation.errors.join(' '));
    }
    const p = validation.params;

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
  }

  function registerBilateralFilterMethod(registry) {
    if (!registry) throw new Error('Registry is required to register Bilateral Filter.');
    registry.register({
      id: 'bilateral-filter',
      name: 'Bilateral Filter',
      description:
        'Edge-aware denoising. Reduces noise while preserving edges better than ordinary Gaussian smoothing.',
      category: 'denoising',
      workerCapable: false,
      parameters: BILATERAL_PARAMETERS,
      defaults: BILATERAL_DEFAULTS,
      validateParams: validateBilateralParams,
      isCompatible: function (imageInfo) {
        return LT().openCvMethodCompatible(imageInfo);
      },
      process: function (frame, params) {
        return applyBilateralFilterToFrame(frame, params);
      },
    });
    return registry;
  }

  return {
    BILATERAL_PARAMETERS: BILATERAL_PARAMETERS,
    BILATERAL_DEFAULTS: BILATERAL_DEFAULTS,
    validateBilateralParams: validateBilateralParams,
    applyBilateralFilterToFrame: applyBilateralFilterToFrame,
    registerBilateralFilterMethod: registerBilateralFilterMethod,
  };
});
