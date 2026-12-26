/**
 * LumaTrace — Unsharp Mask sharpening (not genuine deconvolution/deblurring).
 * result = original + amount × thresholded(original − GaussianBlur(original))
 * Applied on LAB luminance to avoid color shifts.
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

  const KERNEL_ALLOWED = [3, 5, 7, 9];

  const UNSHARP_PARAMETERS = Object.freeze({
    radius: {
      type: 'integer',
      min: 3,
      max: 9,
      default: 5,
      allowed: KERNEL_ALLOWED.slice(),
      label: 'Radius (kernel)',
      description:
        'Odd Gaussian kernel size controlling the blur radius used to form the detail mask.',
    },
    amount: {
      type: 'number',
      min: 0.1,
      max: 3,
      default: 1,
      label: 'Amount',
      description:
        'Sharpening strength. Higher values increase edge contrast and can introduce halos.',
    },
    threshold: {
      type: 'number',
      min: 0,
      max: 32,
      default: 2,
      label: 'Threshold',
      description:
        'Suppresses weak detail differences below this absolute value (0–255 scale) to reduce noise amplification.',
    },
  });

  const UNSHARP_DEFAULTS = Object.freeze({
    radius: 5,
    amount: 1,
    threshold: 2,
  });

  function validateUnsharpParams(input) {
    const api = LT();
    const src = Object.assign({}, UNSHARP_DEFAULTS, input || {});
    const errors = [];

    const kErr = api.validateOddKernel
      ? api.validateOddKernel('radius', src.radius, KERNEL_ALLOWED)
      : null;
    if (kErr) errors.push(kErr);

    const aErr = api.validateFiniteNumber
      ? api.validateFiniteNumber(
          'amount',
          src.amount,
          UNSHARP_PARAMETERS.amount.min,
          UNSHARP_PARAMETERS.amount.max
        )
      : null;
    if (aErr) errors.push(aErr);

    const tErr = api.validateFiniteNumber
      ? api.validateFiniteNumber(
          'threshold',
          src.threshold,
          UNSHARP_PARAMETERS.threshold.min,
          UNSHARP_PARAMETERS.threshold.max
        )
      : null;
    if (tErr) errors.push(tErr);

    if (errors.length) {
      return { ok: false, errors: errors, params: null };
    }
    return {
      ok: true,
      errors: [],
      params: {
        radius: Number(src.radius),
        amount: Number(src.amount),
        threshold: Number(src.threshold),
      },
    };
  }

  /**
   * Apply thresholded unsharp mask on a single-channel float Mat in place of L.
   * @returns {object} CV_8UC1 sharpened luminance Mat (tracked by caller)
   */
  function unsharpSingleChannel(cv, src8u, params, track) {
    const srcF = track(new cv.Mat());
    src8u.convertTo(srcF, cv.CV_32F);

    const blurred = track(new cv.Mat());
    const ksize = new cv.Size(params.radius, params.radius);
    // sigma=0 → OpenCV derives from kernel size (radius control).
    cv.GaussianBlur(srcF, blurred, ksize, 0, 0, cv.BORDER_DEFAULT);

    const detail = track(new cv.Mat());
    cv.subtract(srcF, blurred, detail);

    if (params.threshold > 0) {
      // Zero out weak differences to limit noise boost / fine grain halos.
      const data = detail.data32F;
      const thr = params.threshold;
      for (let i = 0; i < data.length; i++) {
        if (Math.abs(data[i]) < thr) data[i] = 0;
      }
    }

    // scale detail by amount (CV_32F); convertTo avoids allocating a constant Mat.
    const scaled = track(new cv.Mat());
    detail.convertTo(scaled, cv.CV_32F, params.amount, 0);

    const sharpened = track(new cv.Mat());
    cv.add(srcF, scaled, sharpened);

    const out8 = track(new cv.Mat());
    // Saturate cast into 8-bit to prevent uncontrolled wrapping.
    sharpened.convertTo(out8, cv.CV_8U);
    return out8;
  }

  function applyUnsharpMaskToFrame(frame, params) {
    const api = LT();
    const validation = validateUnsharpParams(params);
    if (!validation.ok) {
      throw new Error(validation.errors.join(' '));
    }
    const p = validation.params;
    const cv = api.requireOpenCvReady('Unsharp Mask');

    if (typeof cv.GaussianBlur !== 'function') {
      throw new Error('cv.GaussianBlur is unavailable in the loaded OpenCV runtime.');
    }

    return api.withOpenCvResources(function (track) {
      const converted = api.matFromFrame(cv, frame);
      const rgba = track(converted.mat);
      const alpha = api.extractAlphaMat(cv, rgba, track);

      let outRgba;

      if (converted.grayscale) {
        const gray = track(new cv.Mat());
        cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
        const sharp = unsharpSingleChannel(cv, gray, p, track);
        const rgb = track(new cv.Mat());
        cv.cvtColor(sharp, rgb, cv.COLOR_GRAY2RGB);
        outRgba = api.mergeRgbAndAlpha(cv, rgb, alpha, track);
      } else {
        // Luminance-only sharpening avoids chroma shifts.
        const rgb = track(new cv.Mat());
        cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
        const lab = track(new cv.Mat());
        cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
        const channels = track(new cv.MatVector());
        cv.split(lab, channels);
        const lChannel = channels.get(0);
        const lSharp = unsharpSingleChannel(cv, lChannel, p, track);

        const merged = track(new cv.MatVector());
        merged.push_back(lSharp);
        merged.push_back(channels.get(1));
        merged.push_back(channels.get(2));
        const labOut = track(new cv.Mat());
        cv.merge(merged, labOut);
        const rgbOut = track(new cv.Mat());
        cv.cvtColor(labOut, rgbOut, cv.COLOR_Lab2RGB);
        outRgba = api.mergeRgbAndAlpha(cv, rgbOut, alpha, track);
      }

      return api.frameFromRgbaMat(cv, outRgba);
    });
  }

  function registerUnsharpMaskMethod(registry) {
    if (!registry) throw new Error('Registry is required to register Unsharp Mask.');
    registry.register({
      id: 'unsharp-mask',
      name: 'Unsharp Mask',
      description:
        'Classical sharpening via a Gaussian detail mask. Improves apparent sharpness; it is not genuine blur deconvolution.',
      category: 'deblurring',
      workerCapable: false,
      parameters: UNSHARP_PARAMETERS,
      defaults: UNSHARP_DEFAULTS,
      validateParams: validateUnsharpParams,
      isCompatible: function (imageInfo) {
        return LT().openCvMethodCompatible(imageInfo);
      },
      process: function (frame, params) {
        return applyUnsharpMaskToFrame(frame, params);
      },
    });
    return registry;
  }

  return {
    UNSHARP_PARAMETERS: UNSHARP_PARAMETERS,
    UNSHARP_DEFAULTS: UNSHARP_DEFAULTS,
    validateUnsharpParams: validateUnsharpParams,
    applyUnsharpMaskToFrame: applyUnsharpMaskToFrame,
    registerUnsharpMaskMethod: registerUnsharpMaskMethod,
  };
});
