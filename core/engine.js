/**
 * LumaTrace — enhancement engine facade (registry + pipeline + UI preset mapping).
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

  /**
   * Map Stage 1 UI method + sliders onto pipeline steps.
   * Preserves existing combined-adjustment behaviour via basic-adjust.
   */
  function planUiEnhancementSteps(methodId, sliders, metricsDisplay) {
    const api = LT();
    let active = methodId || 'balanced';
    if (active === 'auto') {
      // Caller should resolve auto via analysis first; fallback to balanced.
      active = 'balanced';
    }

    // OpenCV methods use registered processors; core validateParams remains authoritative.
    if (active === 'clahe') {
      const src = sliders || {};
      const defaults =
        (api.CLAHE_DEFAULTS && {
          clipLimit: api.CLAHE_DEFAULTS.clipLimit,
          tileGridSize: api.CLAHE_DEFAULTS.tileGridSize,
        }) || { clipLimit: 2, tileGridSize: 8 };
      return [
        {
          methodId: 'clahe',
          params: {
            clipLimit: src.clipLimit != null ? src.clipLimit : defaults.clipLimit,
            tileGridSize: src.tileGridSize != null ? src.tileGridSize : defaults.tileGridSize,
          },
          uiMethod: 'clahe',
        },
      ];
    }

    if (active === 'median-blur') {
      const src = sliders || {};
      const defaults = (api.MEDIAN_DEFAULTS && { kernelSize: api.MEDIAN_DEFAULTS.kernelSize }) || {
        kernelSize: 3,
      };
      return [
        {
          methodId: 'median-blur',
          params: {
            kernelSize: src.kernelSize != null ? src.kernelSize : defaults.kernelSize,
          },
          uiMethod: 'median-blur',
        },
      ];
    }

    if (active === 'gaussian-blur') {
      const src = sliders || {};
      const defaults = api.GAUSSIAN_DEFAULTS || { kernelSize: 3, sigma: 0.8 };
      return [
        {
          methodId: 'gaussian-blur',
          params: {
            kernelSize: src.kernelSize != null ? src.kernelSize : defaults.kernelSize,
            sigma: src.sigma != null ? src.sigma : defaults.sigma,
          },
          uiMethod: 'gaussian-blur',
        },
      ];
    }

    if (active === 'bilateral-filter') {
      const src = sliders || {};
      const defaults = api.BILATERAL_DEFAULTS || {
        diameter: 5,
        sigmaColor: 50,
        sigmaSpace: 50,
      };
      return [
        {
          methodId: 'bilateral-filter',
          params: {
            diameter: src.diameter != null ? src.diameter : defaults.diameter,
            sigmaColor: src.sigmaColor != null ? src.sigmaColor : defaults.sigmaColor,
            sigmaSpace: src.sigmaSpace != null ? src.sigmaSpace : defaults.sigmaSpace,
          },
          uiMethod: 'bilateral-filter',
        },
      ];
    }

    if (active === 'unsharp-mask') {
      const src = sliders || {};
      const defaults = api.UNSHARP_DEFAULTS || { radius: 5, amount: 1, threshold: 2 };
      return [
        {
          methodId: 'unsharp-mask',
          params: {
            radius: src.radius != null ? src.radius : defaults.radius,
            amount: src.amount != null ? src.amount : defaults.amount,
            threshold: src.threshold != null ? src.threshold : defaults.threshold,
          },
          uiMethod: 'unsharp-mask',
        },
      ];
    }

    if (active === 'ai-upscale-x4') {
      return [{ methodId: 'ai-upscale-x4', params: {}, uiMethod: 'ai-upscale-x4' }];
    }

    if (active === 'ai-deblur-nafnet-gopro-w32') {
      return [
        {
          methodId: 'ai-deblur-nafnet-gopro-w32',
          params: {},
          uiMethod: 'ai-deblur-nafnet-gopro-w32',
        },
      ];
    }

    const resolved = api.resolveEnhancementParams(active, sliders || {}, metricsDisplay || {});
    return [
      {
        methodId: 'basic-adjust',
        params: {
          brightness: resolved.brightness,
          contrast: resolved.contrast,
          saturation: resolved.saturation,
          sharpness: resolved.sharpness,
        },
        uiMethod: active,
      },
    ];
  }

  function createEnhancementEngine(options) {
    const api = LT();
    const registry = api.createRegistry();
    if (!options || options.registerBuiltins !== false) {
      api.registerBuiltinMethods(registry);
    }
    if ((!options || options.registerClahe !== false) && typeof api.registerClaheMethod === 'function') {
      api.registerClaheMethod(registry);
    }
    if (
      (!options || options.registerDenoising !== false) &&
      typeof api.registerDenoisingMethods === 'function'
    ) {
      api.registerDenoisingMethods(registry);
    }
    if (
      (!options || options.registerDeblurring !== false) &&
      typeof api.registerDeblurringMethods === 'function'
    ) {
      api.registerDeblurringMethods(registry);
    }
    let srProvider = null;
    if (
      (!options || options.registerSuperResolution !== false) &&
      typeof api.registerSuperResolutionMethod === 'function'
    ) {
      const sr = (options && options.superResolution) || {};
      const provider =
        sr.provider ||
        (sr.client || sr.createClient
          ? api.createSuperResolutionProvider({ client: sr.client, createClient: sr.createClient })
          : null);
      srProvider = api.registerSuperResolutionMethod(registry, provider ? { provider: provider } : undefined);
    }

    let nafnetProvider = null;
    if (
      (!options || options.registerNafnetDeblur !== false) &&
      typeof api.registerNafnetDeblurMethod === 'function'
    ) {
      const nd = (options && options.nafnetDeblur) || {};
      const provider =
        nd.provider ||
        (nd.client || nd.createClient
          ? api.createNafnetDeblurProvider({ client: nd.client, createClient: nd.createClient })
          : null);
      nafnetProvider = api.registerNafnetDeblurMethod(registry, provider ? { provider: provider } : undefined);
    }

    let uiGeneration = 0;
    let uiController = null;

    function displayNameFor(methodId) {
      const method = registry.get(methodId);
      return (api.METHOD_NAMES && api.METHOD_NAMES[methodId]) || (method && method.name) || methodId;
    }

    function isThenable(value) {
      return !!value && typeof value.then === 'function';
    }

    /** Shared tail of the UI entry points: annotate and expose a canvas when a DOM exists. */
    function finishUiResult(result, methodId, requireCanvas) {
      if (!result.ok) return result;
      result.meta.uiMethod = methodId;
      result.meta.displayName = displayNameFor(methodId);
      // Convenience for existing UI: expose canvas directly
      result.canvas = result.image && result.image.canvas ? result.image.canvas : null;
      if (!result.canvas && result.image && (requireCanvas || typeof document !== 'undefined')) {
        try {
          const canvasFrame = api.ensureCanvasFrame(result.image);
          result.canvas = canvasFrame.canvas;
          result.image = canvasFrame;
        } catch (err) {
          return api.createErrorResult(err.message || String(err), result.steps, result.meta);
        }
      }
      return result;
    }

    return {
      registry: registry,

      listMethods() {
        return registry.list();
      },

      getMethod(id) {
        return registry.get(id);
      },

      /**
       * @param {object} frame
       * @param {Array<{methodId:string,params?:object}>} steps
       * @param {object} [context]
       */
      run(frame, steps, context) {
        return api.runPipeline(frame, steps, {
          registry: registry,
          context: context || {},
          cloneOriginal: true,
        });
      },

      /**
       * Run a single registered method. Returns a Promise for asynchronous methods.
       */
      runMethod(frame, methodId, params, context) {
        return this.run(frame, [{ methodId: methodId, params: params || {} }], context);
      },

      /** Always resolves with a ProcessingResult, for sync and async plans alike. */
      runAsync(frame, steps, context) {
        try {
          return Promise.resolve(this.run(frame, steps, context));
        } catch (err) {
          return Promise.reject(err);
        }
      },

      /** True when the method's process() is asynchronous (worker-backed). */
      isAsyncMethod(id) {
        const method = registry.get(id);
        return !!(method && method.async === true);
      },

      getSuperResolutionProvider() {
        return srProvider;
      },

      /** Terminates the AI Upscale worker (if this engine's provider owns one); recreated on demand. */
      releaseSuperResolution() {
        if (srProvider) srProvider.dispose();
      },

      getNafnetDeblurProvider() {
        return nafnetProvider;
      },

      /** Terminates the NAFNet deblur worker (if this engine's provider owns one); recreated on demand. */
      releaseNafnetDeblur() {
        if (nafnetProvider) nafnetProvider.dispose();
      },

      /**
       * Stage 1 UI-compatible entry point.
       * @param {{source:CanvasImageSource, methodId:string, sliders:object, metrics?:object, recommendedMethod?:string}} input
       */
      runUiEnhancement(input) {
        const source = input && input.source;
        if (!source) {
          return api.createErrorResult('Спочатку завантажте фото.');
        }

        let methodId = (input && input.methodId) || 'balanced';
        if (methodId === 'auto') {
          methodId = (input && input.recommendedMethod) || 'balanced';
        }

        let frame;
        try {
          frame = api.createFrameFromSource(source);
        } catch (err) {
          return api.createErrorResult(err.message || String(err));
        }

        const steps = planUiEnhancementSteps(methodId, input.sliders, input.metrics);
        const result = this.run(frame, steps, {
          uiMethod: methodId,
          metrics: input.metrics || null,
        });

        // Asynchronous methods (AI Upscale) yield a Promise; synchronous ones are unchanged.
        if (isThenable(result)) {
          return result.then(function (r) {
            return finishUiResult(r, methodId, true);
          });
        }
        return finishUiResult(result, methodId, true);
      },

      /**
       * Asynchronous UI entry point (always resolves with a ProcessingResult).
       * Every call supersedes the previous one: the earlier request is cancelled and, if it
       * still completes, resolves with ok=false / SUPERSEDED, so a stale image can never
       * replace a newer one.
       * @param {{source?:CanvasImageSource, frame?:object, methodId:string, sliders?:object,
       *   metrics?:object, recommendedMethod?:string, signal?:AbortSignal,
       *   onProgress?:Function, superResolution?:object, nafnetDeblur?:object}} input
       */
      runUiEnhancementAsync(input) {
        const self = this;
        const generation = ++uiGeneration;
        if (uiController) uiController.abort();
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        uiController = controller;
        const external = input && input.signal;
        const relay = function () {
          if (controller) controller.abort();
        };
        if (external) {
          if (external.aborted) relay();
          else external.addEventListener('abort', relay);
        }
        const cleanup = function () {
          if (external) external.removeEventListener('abort', relay);
          if (uiController === controller) uiController = null;
        };
        const settle = function (result, methodId) {
          cleanup();
          if (generation !== uiGeneration) {
            return api.createErrorResult(
              { message: 'Result discarded: a newer enhancement request was started.', code: 'SUPERSEDED', methodId: methodId },
              result && result.steps,
              Object.assign({}, result && result.meta, { superseded: true })
            );
          }
          return finishUiResult(result, methodId, false);
        };

        let methodId = (input && input.methodId) || 'balanced';
        if (methodId === 'auto') methodId = (input && input.recommendedMethod) || 'balanced';
        let frame = input && input.frame;
        try {
          if (!frame) {
            if (!input || !input.source) return Promise.resolve(settle(api.createErrorResult('Спочатку завантажте фото.'), methodId));
            frame = api.createFrameFromSource(input.source);
          }
          const steps = planUiEnhancementSteps(methodId, input.sliders, input.metrics);
          const run = self.run(frame, steps, {
            uiMethod: methodId,
            metrics: input.metrics || null,
            signal: controller ? controller.signal : external,
            onProgress: input.onProgress,
            superResolution: input.superResolution,
            nafnetDeblur: input.nafnetDeblur,
          });
          return Promise.resolve(run).then(
            function (r) {
              return settle(r, methodId);
            },
            function (err) {
              return settle(api.createErrorResult(err.message || String(err)), methodId);
            }
          );
        } catch (err) {
          return Promise.resolve(settle(api.createErrorResult(err.message || String(err)), methodId));
        }
      },
    };
  }

  let defaultEngine = null;

  function getDefaultEngine() {
    if (!defaultEngine) {
      defaultEngine = createEnhancementEngine();
    }
    return defaultEngine;
  }

  /**
   * Worker compatibility notes.
   * AI Upscale ×4 and AI Deblurring (NAFNet) each use a dedicated module Worker
   * (never the main thread). CSS-filter methods still run on the main thread;
   * a general OffscreenCanvas worker is deferred.
   */
  function getWorkerCompatibilityReport() {
    const engine = getDefaultEngine();
    const methods = engine.listMethods().map((listed) => engine.getMethod(listed.id) || listed);
    return {
      workerIntroduced: true,
      reason:
        'AI Upscale ×4 and AI Deblurring (NAFNet GoPro w32) each run exclusively in a dedicated Web Worker with one ONNX session (separate clients; never shared). CSS-filter methods still need Canvas/OffscreenCanvas on the main thread; a general OffscreenCanvas worker for those is deferred. Recommended later: OffscreenCanvas + transferable ImageData for remaining workerCapable methods (e.g. sharp).',
      methods: methods.map((m) => ({
        id: m.id,
        workerCapable: !!m.workerCapable,
        async: !!m.async,
      })),
      blockingRisks: [
        'basic-adjust / balanced full-resolution Canvas filter draw',
        'sharp Laplacian pass over all pixels on the main thread',
        'export toDataURL / toBlob for large images',
        'AI Upscale on large inputs (≤1 MP hard limit; 512×512 ≈ 45–60 s WASM)',
        'AI Deblurring on large inputs (≤1024×1024 hard limit; ~20 s @512², ~45 s @768², ~100 s+ @1024² WASM; non-preemptible without worker terminate)',
      ],
    };
  }

  return {
    planUiEnhancementSteps,
    createEnhancementEngine,
    getDefaultEngine,
    getWorkerCompatibilityReport,
  };
});
