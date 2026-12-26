/**
 * LumaTrace — CLAHE enhancement method (OpenCV.js).
 * Uses new cv.CLAHE(clipLimit, tileGridSize) for the verified TechStark 5.0.0 build.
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

  const CLAHE_PARAMETERS = Object.freeze({
    clipLimit: {
      type: 'number',
      min: 1,
      max: 40,
      default: 2,
      label: 'Clip limit',
      description:
        'Contrast limiting threshold. Higher values allow stronger local contrast; lower values reduce noise amplification.',
    },
    tileGridSize: {
      type: 'integer',
      min: 2,
      max: 16,
      default: 8,
      label: 'Tile grid size',
      description:
        'Image is divided into tileGridSize × tileGridSize tiles for local histogram equalization.',
    },
  });

  const CLAHE_DEFAULTS = Object.freeze({
    clipLimit: 2,
    tileGridSize: 8,
  });

  /**
   * Validate CLAHE parameters. Rejects NaN/Infinity/non-integers for grid size.
   */
  function validateClaheParams(input) {
    const src = Object.assign({}, CLAHE_DEFAULTS, input || {});
    const errors = [];

    const clip = Number(src.clipLimit);
    if (!Number.isFinite(clip)) {
      errors.push('clipLimit must be a finite number.');
    } else if (clip < CLAHE_PARAMETERS.clipLimit.min || clip > CLAHE_PARAMETERS.clipLimit.max) {
      errors.push(
        'clipLimit must be between ' +
          CLAHE_PARAMETERS.clipLimit.min +
          ' and ' +
          CLAHE_PARAMETERS.clipLimit.max +
          '.'
      );
    }

    const tileRaw = src.tileGridSize;
    const tile = Number(tileRaw);
    if (!Number.isFinite(tile)) {
      errors.push('tileGridSize must be a finite number.');
    } else if (!Number.isInteger(tile)) {
      errors.push('tileGridSize must be an integer.');
    } else if (tile < CLAHE_PARAMETERS.tileGridSize.min || tile > CLAHE_PARAMETERS.tileGridSize.max) {
      errors.push(
        'tileGridSize must be between ' +
          CLAHE_PARAMETERS.tileGridSize.min +
          ' and ' +
          CLAHE_PARAMETERS.tileGridSize.max +
          '.'
      );
    } else if (tile <= 0) {
      errors.push('tileGridSize must be positive.');
    }

    if (errors.length) {
      return { ok: false, errors: errors, params: null };
    }

    return {
      ok: true,
      errors: [],
      params: {
        clipLimit: clip,
        tileGridSize: tile,
      },
    };
  }

  /**
   * Create a CLAHE object using the API available in the loaded runtime.
   * Verified build: new cv.CLAHE(clipLimit, new cv.Size(n, n)).
   */
  function createClaheInstance(cv, clipLimit, tileGridSize) {
    const size = new cv.Size(tileGridSize, tileGridSize);
    if (typeof cv.createCLAHE === 'function') {
      return cv.createCLAHE(clipLimit, size);
    }
    if (typeof cv.CLAHE === 'function') {
      return new cv.CLAHE(clipLimit, size);
    }
    throw new Error('CLAHE is unavailable in the loaded OpenCV runtime.');
  }

  function requireOpenCvReady() {
    const api = LT();
    if (!api.getOpenCvState || !api.getOpenCvState().ready) {
      throw new Error(
        'OpenCV is not ready. Call ensureOpenCv() before running CLAHE.'
      );
    }
    return api.getOpenCv();
  }

  /**
   * Apply CLAHE to luminance. Color images use LAB; grayscale uses single channel.
   * @param {object} frame ImageFrame
   * @param {{clipLimit:number,tileGridSize:number}} params
   * @returns {object} new ImageFrame
   */
  function applyClaheToFrame(frame, params) {
    const api = LT();
    const cv = requireOpenCvReady();
    const validation = validateClaheParams(params);
    if (!validation.ok) {
      throw new Error(validation.errors.join(' '));
    }
    const p = validation.params;

    return api.withOpenCvResources(function (track) {
      const converted = api.matFromFrame(cv, frame);
      const rgba = track(converted.mat);
      const alpha = api.extractAlphaMat(cv, rgba, track);
      const clahe = track(createClaheInstance(cv, p.clipLimit, p.tileGridSize));

      let outRgba;

      if (converted.grayscale) {
        const gray = track(new cv.Mat());
        cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
        const enhanced = track(new cv.Mat());
        clahe.apply(gray, enhanced);
        const rgb = track(new cv.Mat());
        cv.cvtColor(enhanced, rgb, cv.COLOR_GRAY2RGB);
        outRgba = api.mergeRgbAndAlpha(cv, rgb, alpha, track);
      } else {
        const rgb = track(new cv.Mat());
        cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
        const lab = track(new cv.Mat());
        cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
        const labChannels = track(new cv.MatVector());
        cv.split(lab, labChannels);
        const lChannel = labChannels.get(0);
        const lEnhanced = track(new cv.Mat());
        clahe.apply(lChannel, lEnhanced);

        const mergedChannels = track(new cv.MatVector());
        mergedChannels.push_back(lEnhanced);
        mergedChannels.push_back(labChannels.get(1));
        mergedChannels.push_back(labChannels.get(2));
        const labOut = track(new cv.Mat());
        cv.merge(mergedChannels, labOut);

        const rgbOut = track(new cv.Mat());
        cv.cvtColor(labOut, rgbOut, cv.COLOR_Lab2RGB);
        outRgba = api.mergeRgbAndAlpha(cv, rgbOut, alpha, track);
      }

      // Copy out before tracked resources are deleted in finally.
      return api.frameFromRgbaMat(cv, outRgba);
    });
  }

  function registerClaheMethod(registry) {
    const api = LT();
    if (!registry) throw new Error('Registry is required to register CLAHE.');

    registry.register({
      id: 'clahe',
      name: 'CLAHE',
      description:
        'Contrast Limited Adaptive Histogram Equalization — local contrast enhancement with contrast limiting on the luminance channel.',
      category: 'contrast enhancement',
      workerCapable: false,
      parameters: CLAHE_PARAMETERS,
      defaults: CLAHE_DEFAULTS,
      validateParams(params) {
        return validateClaheParams(params);
      },
      isCompatible(imageInfo) {
        if (!imageInfo || !imageInfo.width || !imageInfo.height) {
          return { ok: false, reason: 'Image dimensions are required.' };
        }
        if (imageInfo.width < 2 || imageInfo.height < 2) {
          return { ok: false, reason: 'CLAHE requires at least a 2×2 image.' };
        }
        const state = api.getOpenCvState ? api.getOpenCvState() : null;
        if (state && state.state === 'error') {
          return { ok: false, reason: state.error || 'OpenCV failed to initialize.' };
        }
        return { ok: true };
      },
      process(frame, params) {
        return applyClaheToFrame(frame, params);
      },
    });

    return registry;
  }

  return {
    CLAHE_PARAMETERS: CLAHE_PARAMETERS,
    CLAHE_DEFAULTS: CLAHE_DEFAULTS,
    validateClaheParams: validateClaheParams,
    createClaheInstance: createClaheInstance,
    applyClaheToFrame: applyClaheToFrame,
    registerClaheMethod: registerClaheMethod,
  };
});
