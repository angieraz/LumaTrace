/**
 * LumaTrace — register Stage 1 enhancement methods into the engine registry.
 * No new algorithms: wraps existing Canvas / buffer operations.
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

  function requireDom(methodId) {
    if (typeof document === 'undefined') {
      throw new Error(
        'Method "' + methodId + '" requires a browser Canvas environment.'
      );
    }
  }

  function applyCssFilters(sourceCanvas, filters) {
    requireDom('canvas-filter');
    const canvas = document.createElement('canvas');
    canvas.width = sourceCanvas.width;
    canvas.height = sourceCanvas.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.filter = filters;
    ctx.drawImage(sourceCanvas, 0, 0);
    ctx.filter = 'none';
    return canvas;
  }

  function registerBuiltinMethods(registry) {
    const api = LT();
    const validateNumericParams = api.validateNumericParams;
    const createFrameFromCanvas = api.createFrameFromCanvas;
    const createFrameFromBuffer = api.createFrameFromBuffer;
    const ensureCanvasFrame = api.ensureCanvasFrame;
    const getFramePixels = api.getFramePixels;
    const applySharpenToBuffers = api.applySharpenToBuffers;
    const enhanceImage = api.enhanceImage;

    if (!registry || !validateNumericParams) {
      throw new Error('Registry API is not available.');
    }

    function defaultCompatible(imageInfo) {
      if (!imageInfo || !imageInfo.width || !imageInfo.height) {
        return { ok: false, reason: 'Image dimensions are required.' };
      }
      return { ok: true };
    }

    // Composite method preserving Stage 1 enhanceImage behaviour.
    registry.register({
      id: 'basic-adjust',
      name: 'Базова корекція',
      description:
        'Комбінована корекція яскравості, контрасту, насиченості та різкості (поведінка Stage 1).',
      category: 'composite',
      workerCapable: false,
      parameters: {
        brightness: { type: 'number', min: -60, max: 60, default: 0, label: 'Яскравість' },
        contrast: { type: 'number', min: -50, max: 80, default: 0, label: 'Контраст' },
        saturation: { type: 'number', min: -80, max: 100, default: 0, label: 'Насиченість' },
        sharpness: { type: 'number', min: 0, max: 100, default: 0, label: 'Різкість' },
      },
      defaults: { brightness: 0, contrast: 0, saturation: 0, sharpness: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        requireDom('basic-adjust');
        const canvasFrame = ensureCanvasFrame(frame);
        const out = enhanceImage(canvasFrame.canvas, params);
        return createFrameFromCanvas(out);
      },
    });

    registry.register({
      id: 'brightness',
      name: 'Корекція яскравості',
      description: 'Для темних або пересвічених фото.',
      category: 'tone',
      workerCapable: false,
      parameters: {
        amount: { type: 'number', min: -60, max: 60, default: 0, label: 'Яскравість' },
      },
      defaults: { amount: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        const canvasFrame = ensureCanvasFrame(frame);
        const out = applyCssFilters(
          canvasFrame.canvas,
          'brightness(' + (100 + params.amount / 1.5) + '%)'
        );
        return createFrameFromCanvas(out);
      },
    });

    registry.register({
      id: 'contrast',
      name: 'Підсилення контрасту',
      description: 'Розширення тонального діапазону.',
      category: 'tone',
      workerCapable: false,
      parameters: {
        amount: { type: 'number', min: -50, max: 80, default: 0, label: 'Контраст' },
      },
      defaults: { amount: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        const canvasFrame = ensureCanvasFrame(frame);
        const out = applyCssFilters(
          canvasFrame.canvas,
          'contrast(' + (100 + params.amount) + '%)'
        );
        return createFrameFromCanvas(out);
      },
    });

    registry.register({
      id: 'saturation',
      name: 'Насиченість кольорів',
      description: 'Корекція кольорової виразності.',
      category: 'color',
      workerCapable: false,
      parameters: {
        amount: { type: 'number', min: -80, max: 100, default: 0, label: 'Насиченість' },
      },
      defaults: { amount: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        const canvasFrame = ensureCanvasFrame(frame);
        const out = applyCssFilters(
          canvasFrame.canvas,
          'saturate(' + (100 + params.amount) + '%)'
        );
        return createFrameFromCanvas(out);
      },
    });

    registry.register({
      id: 'sharp',
      name: 'Різкість',
      description:
        'Підкреслення локальних деталей (Laplacian-style). Не відновлює втрачену інформацію.',
      category: 'detail',
      workerCapable: true,
      parameters: {
        amount: { type: 'number', min: 0, max: 100, default: 0, label: 'Різкість' },
      },
      defaults: { amount: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible(imageInfo) {
        const base = defaultCompatible(imageInfo);
        if (!base.ok) return base;
        if (imageInfo.width < 3 || imageInfo.height < 3) {
          return { ok: false, reason: 'Sharpening requires at least a 3×3 image.' };
        }
        return { ok: true };
      },
      process(frame, params) {
        const pixels = getFramePixels(frame);
        const out = new Uint8ClampedArray(pixels.data.length);
        applySharpenToBuffers(
          pixels.data,
          out,
          pixels.width,
          pixels.height,
          params.amount
        );
        return createFrameFromBuffer(pixels.width, pixels.height, out);
      },
    });

    registry.register({
      id: 'balanced',
      name: 'Збалансований режим',
      description: 'М’яка корекція кількох параметрів.',
      category: 'composite',
      workerCapable: false,
      parameters: {
        brightness: { type: 'number', min: -60, max: 60, default: 8, label: 'Яскравість' },
        contrast: { type: 'number', min: -50, max: 80, default: 12, label: 'Контраст' },
        saturation: { type: 'number', min: -80, max: 100, default: 8, label: 'Насиченість' },
        sharpness: { type: 'number', min: 0, max: 100, default: 0, label: 'Різкість' },
      },
      defaults: { brightness: 8, contrast: 12, saturation: 8, sharpness: 0 },
      validateParams(params) {
        return validateNumericParams(this.parameters, params, this.defaults);
      },
      isCompatible: defaultCompatible,
      process(frame, params) {
        requireDom('balanced');
        const canvasFrame = ensureCanvasFrame(frame);
        const out = enhanceImage(canvasFrame.canvas, params);
        return createFrameFromCanvas(out);
      },
    });

    // Metadata / discovery entry for auto mode. Planning happens in the engine facade.
    registry.register({
      id: 'auto',
      name: 'Авто покращення',
      description: 'Автоматичний вибір методу за результатами аналізу.',
      category: 'meta',
      workerCapable: false,
      parameters: {},
      defaults: {},
      validateParams() {
        return { ok: true, errors: [], params: {} };
      },
      isCompatible: defaultCompatible,
      process() {
        throw new Error(
          'Method "auto" is a planner. Use runUiEnhancement / planUiEnhancementSteps instead of calling it directly in a pipeline.'
        );
      },
    });

    return registry;
  }

  return {
    registerBuiltinMethods,
  };
});
