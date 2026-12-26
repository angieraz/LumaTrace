/**
 * LumaTrace — OpenCV Mat <-> ImageFrame adapter.
 * Canvas/ImageFrame pixels are RGBA. Do not treat them as BGR.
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

  function requireCv(cv) {
    if (!cv || typeof cv.Mat !== 'function') {
      throw new Error('OpenCV Mat API is unavailable.');
    }
    return cv;
  }

  function validateFrame(frame) {
    if (!frame || !frame.width || !frame.height) {
      throw new Error('Invalid ImageFrame: dimensions are required.');
    }
    if (frame.width < 1 || frame.height < 1) {
      throw new Error('Invalid ImageFrame: dimensions must be positive.');
    }
  }

  /**
   * @param {Uint8ClampedArray|Uint8Array} data
   * @returns {boolean}
   */
  function isGrayscaleRgbaData(data) {
    if (!data || data.length < 4) return false;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) return false;
    }
    return true;
  }

  /**
   * Safe delete for OpenCV objects.
   */
  function safeDelete(obj) {
    if (!obj) return;
    try {
      if (typeof obj.delete === 'function') obj.delete();
    } catch (err) {
      // ignore double-delete
    }
  }

  /**
   * Run a callback with automatic Mat/CLAHE cleanup.
   * @param {Function} fn (track) => result ; track(obj) registers for deletion
   */
  function withOpenCvResources(fn) {
    const resources = [];
    function track(obj) {
      if (obj) resources.push(obj);
      return obj;
    }
    try {
      return fn(track);
    } finally {
      for (let i = resources.length - 1; i >= 0; i--) {
        safeDelete(resources[i]);
      }
    }
  }

  /**
   * Copy ImageFrame pixels into a new CV_8UC4 RGBA Mat.
   * Does not mutate the source frame.
   * @returns {{ mat: object, width: number, height: number, grayscale: boolean }}
   * Caller owns mat and must delete it (or use withOpenCvResources).
   */
  function matFromFrame(cv, frame) {
    requireCv(cv);
    validateFrame(frame);
    const api = LT();
    const pixels = api.getFramePixels(frame);
    const expected = pixels.width * pixels.height * 4;
    if (!pixels.data || pixels.data.length !== expected) {
      throw new Error('Invalid ImageFrame: pixel buffer length mismatch.');
    }

    // Copy so OpenCV cannot mutate the frame buffer in place.
    const copy = new Uint8ClampedArray(pixels.data);
    const mat = new cv.Mat(pixels.height, pixels.width, cv.CV_8UC4);
    mat.data.set(copy);

    return {
      mat: mat,
      width: pixels.width,
      height: pixels.height,
      grayscale: isGrayscaleRgbaData(copy),
    };
  }

  /**
   * Copy a CV_8UC4 RGBA Mat into a new buffer ImageFrame.
   */
  function frameFromRgbaMat(cv, rgbaMat) {
    requireCv(cv);
    if (!rgbaMat || rgbaMat.empty && rgbaMat.empty()) {
      throw new Error('Cannot convert an empty Mat to ImageFrame.');
    }
    if (rgbaMat.type() !== cv.CV_8UC4) {
      throw new Error('Expected CV_8UC4 RGBA Mat for ImageFrame conversion.');
    }
    const width = rgbaMat.cols;
    const height = rgbaMat.rows;
    const data = new Uint8ClampedArray(rgbaMat.data);
    return LT().createFrameFromBuffer(width, height, data);
  }

  /**
   * Extract a cloned single-channel alpha Mat (CV_8UC1) from RGBA.
   */
  function extractAlphaMat(cv, rgbaMat, track) {
    const channels = track(new cv.MatVector());
    cv.split(rgbaMat, channels);
    const alpha = track(channels.get(3).clone());
    // channels.get(i) views are owned by MatVector; deleting vector frees them.
    return alpha;
  }

  /**
   * Combine RGB (CV_8UC3) with alpha (CV_8UC1) into RGBA (CV_8UC4).
   */
  function mergeRgbAndAlpha(cv, rgbMat, alphaMat, track) {
    const rgbChannels = track(new cv.MatVector());
    cv.split(rgbMat, rgbChannels);
    const rgbaChannels = track(new cv.MatVector());
    rgbaChannels.push_back(rgbChannels.get(0));
    rgbaChannels.push_back(rgbChannels.get(1));
    rgbaChannels.push_back(rgbChannels.get(2));
    rgbaChannels.push_back(alphaMat);
    const rgba = track(new cv.Mat());
    cv.merge(rgbaChannels, rgba);
    return rgba;
  }

  return {
    isGrayscaleRgbaData: isGrayscaleRgbaData,
    safeDelete: safeDelete,
    withOpenCvResources: withOpenCvResources,
    matFromFrame: matFromFrame,
    frameFromRgbaMat: frameFromRgbaMat,
    extractAlphaMat: extractAlphaMat,
    mergeRgbAndAlpha: mergeRgbAndAlpha,
  };
});
