/**
 * LumaTrace — conventional Canvas-based enhancement operations.
 * Sharpness uses a simple Laplacian-style local contrast boost and does not
 * restore lost image information.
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

  const METHOD_NAMES = Object.freeze({
    auto: 'Автоматичне покращення',
    brightness: 'Корекція яскравості',
    contrast: 'Підсилення контрасту',
    saturation: 'Насиченість кольорів',
    sharp: 'Різкість',
    balanced: 'Збалансований режим',
    clahe: 'CLAHE — адаптивне вирівнювання гістограми з обмеженням контрасту',
    'median-blur': 'Медіанний фільтр (Median Filter)',
    'gaussian-blur': 'Фільтр Гауса (Gaussian Blur)',
    'bilateral-filter': 'Білатеральний фільтр (Bilateral Filter)',
    'unsharp-mask': 'Маска нерізкості (Unsharp Mask)',
    'ai-upscale-x4': 'AI Upscale ×4',
    'ai-deblur-nafnet-gopro-w32': 'AI Deblurring',
  });

  /**
   * Resolve slider defaults for a selected method.
   * @param {string} method
   * @param {{brightness:number,contrast:number,saturation:number,sharpness:number}} sliders
   * @param {{brightness?:number}} [metricsDisplay]
   */
  function resolveEnhancementParams(method, sliders, metricsDisplay) {
    let br = Number(sliders.brightness) || 0;
    let co = Number(sliders.contrast) || 0;
    let sa = Number(sliders.saturation) || 0;
    let sh = Number(sliders.sharpness) || 0;
    const resolvedMethod = method || 'balanced';

    if (resolvedMethod === 'brightness' && br === 0) {
      const bright = metricsDisplay && metricsDisplay.brightness;
      br = bright != null && bright < 35 ? 25 : -18;
    }
    if (resolvedMethod === 'contrast' && co === 0) co = 25;
    if (resolvedMethod === 'saturation' && sa === 0) sa = 25;
    if (resolvedMethod === 'balanced') {
      if (br === 0) br = 8;
      if (co === 0) co = 12;
      if (sa === 0) sa = 8;
    }
    if (resolvedMethod === 'sharp' && sh === 0) sh = 45;

    return { method: resolvedMethod, brightness: br, contrast: co, saturation: sa, sharpness: sh };
  }

  /**
   * Apply unsharp-style Laplacian boost on RGBA buffers.
   * Border pixels are preserved from the source (fixes black/transparent rim).
   * @param {Uint8ClampedArray|Uint8Array} src
   * @param {Uint8ClampedArray|Uint8Array} dst
   * @param {number} width
   * @param {number} height
   * @param {number} sharpness 0..100
   */
  function applySharpenToBuffers(src, dst, width, height, sharpness) {
    if (dst !== src) {
      dst.set(src);
    } else {
      // Work on a copy if in-place was requested incorrectly.
      src = new Uint8ClampedArray(src);
      dst.set(src);
    }

    if (!sharpness || width < 3 || height < 3) {
      return dst;
    }

    const amount = (sharpness / 100) * 0.65;
    const a = src;
    const b = dst;

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = (y * width + x) * 4;
        for (let k = 0; k < 3; k++) {
          const center = a[i + k];
          const up = a[i - width * 4 + k];
          const down = a[i + width * 4 + k];
          const left = a[i - 4 + k];
          const right = a[i + 4 + k];
          b[i + k] = Math.max(
            0,
            Math.min(255, center + amount * (4 * center - up - down - left - right))
          );
        }
        b[i + 3] = a[i + 3];
      }
    }

    return dst;
  }

  /**
   * Enhance an HTML image into a new canvas.
   * @param {CanvasImageSource} original
   * @param {{brightness:number,contrast:number,saturation:number,sharpness:number}} params
   * @returns {HTMLCanvasElement}
   */
  function enhanceImage(original, params) {
    const width = original.naturalWidth || original.width;
    const height = original.naturalHeight || original.height;
    if (!width || !height) {
      throw new Error('Image has invalid dimensions.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const br = params.brightness || 0;
    const co = params.contrast || 0;
    const sa = params.saturation || 0;
    const sh = params.sharpness || 0;

    ctx.filter = `brightness(${100 + br / 1.5}%) contrast(${100 + co}%) saturate(${100 + sa}%)`;
    ctx.drawImage(original, 0, 0);
    ctx.filter = 'none';

    if (sh > 0) {
      const src = ctx.getImageData(0, 0, width, height);
      const out = ctx.createImageData(width, height);
      applySharpenToBuffers(src.data, out.data, width, height, sh);
      ctx.putImageData(out, 0, 0);
    }

    return canvas;
  }

  return {
    METHOD_NAMES,
    resolveEnhancementParams,
    applySharpenToBuffers,
    enhanceImage,
  };
});
