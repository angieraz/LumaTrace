/**
 * LumaTrace — statistical image analysis and enhancement recommendation.
 * Uses simple pixel statistics (not advanced computer vision / AI).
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

  /**
   * Compute brightness / contrast / saturation metrics from RGBA pixel data.
   * @param {Uint8ClampedArray|Uint8Array|number[]} data
   * @param {number} [pixelCount]
   * @returns {{mean:number,sd:number,satMean:number,brightness:number,contrast:number,saturation:number}}
   */
  function computeMetrics(data, pixelCount) {
    const n = pixelCount != null ? pixelCount : data.length / 4;
    if (!n || data.length < 4) {
      return {
        mean: 0,
        sd: 0,
        satMean: 0,
        brightness: 0,
        contrast: 0,
        saturation: 0,
      };
    }

    let sum = 0;
    let sum2 = 0;
    let sat = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      sum += y;
      sum2 += y * y;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      sat += max ? (max - min) / max : 0;
    }

    const mean = sum / n;
    const sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    const satMean = sat / n;

    return {
      mean,
      sd,
      satMean,
      brightness: Math.round((mean / 255) * 100),
      contrast: Math.round((sd / 128) * 100),
      saturation: Math.round(satMean * 100),
    };
  }

  /**
   * Recommend a conventional enhancement method from metrics.
   * @param {{mean:number,sd:number,satMean:number}} metrics
   * @returns {{method:string,title:string,description:string}}
   */
  function recommendMethod(metrics) {
    const mean = metrics.mean;
    const sd = metrics.sd;
    const s = metrics.satMean;

    if (mean < 90) {
      return {
        method: 'brightness',
        title: 'Корекція яскравості',
        description:
          'Зображення має низьку середню яскравість. Спробуйте підняти експозицію та перевірити деталі у тінях.',
      };
    }
    if (mean > 210) {
      return {
        method: 'brightness',
        title: 'Зменшення яскравості',
        description:
          'Зображення світле. Невелике зниження яскравості може допомогти зберегти світлі ділянки.',
      };
    }
    if (sd < 45) {
      return {
        method: 'contrast',
        title: 'Підсилення контрасту',
        description:
          'Тональний розкид невеликий. Підсилення контрасту може зробити деталі виразнішими.',
      };
    }
    if (s < 0.18) {
      return {
        method: 'saturation',
        title: 'Корекція насиченості',
        description:
          'Кольори мають невисоку насиченість. Легка корекція може покращити кольорову виразність.',
      };
    }
    return {
      method: 'balanced',
      title: 'Збалансований режим',
      description:
        'Значення виглядають відносно збалансованими. Спробуйте помірне покращення.',
    };
  }

  /**
   * Analyze an HTMLImageElement / canvas source via an offscreen canvas.
   * Downscales wide images for speed (statistical sample, not full CV).
   * @param {CanvasImageSource} image
   * @param {{maxWidth?:number}} [options]
   */
  function analyzeImage(image, options) {
    const maxWidth = (options && options.maxWidth) || 500;
    const naturalWidth = image.naturalWidth || image.width;
    const naturalHeight = image.naturalHeight || image.height;
    if (!naturalWidth || !naturalHeight) {
      throw new Error('Image has invalid dimensions.');
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    canvas.width = Math.min(naturalWidth, maxWidth);
    canvas.height = Math.round((naturalHeight * canvas.width) / naturalWidth);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const metrics = computeMetrics(imageData.data);
    const recommendation = recommendMethod(metrics);
    return { metrics, recommendation };
  }

  return {
    computeMetrics,
    recommendMethod,
    analyzeImage,
  };
});
