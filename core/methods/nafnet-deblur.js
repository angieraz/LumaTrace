/**
 * LumaTrace — AI Deblurring (NAFNet-GoPro-width32) as a registered enhancement method.
 *
 * Runs only through the NAFNet Worker client (core/workers/nafnet-deblur-client.js):
 * no inference on the calling thread, one worker and one ONNX session per provider.
 * No tiling, resizing, or automatic fallback. Quality gates remain inside the adapter.
 * process() returns a Promise, so the pipeline/engine return Promise<ProcessingResult>.
 *
 * Pipeline context fields used:
 *   onProgress(event)   { methodId, stepIndex, requestId, stage, percent }
 *   signal              AbortSignal — hard cancel via worker terminate
 *   nafnetDeblur        { timeoutMs?, maxInputPixels? } — optional request budgets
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

  const METHOD_ID = 'ai-deblur-nafnet-gopro-w32';
  const HARD_MAX_SIDE = 1024;
  const HARD_MAX_INPUT_PIXELS = 1024 * 1024;
  const LIMITS = Object.freeze({
    maxInputSide: HARD_MAX_SIDE,
    maxInputPixels: HARD_MAX_INPUT_PIXELS,
  });
  const CONTEXT_OPTION_KEYS = ['timeoutMs', 'maxInputPixels'];
  const PROGRESS_FIELDS = ['stage', 'percent'];

  function LT() {
    return root.LumaTrace || {};
  }

  function now() {
    return root.performance && root.performance.now ? root.performance.now() : Date.now();
  }

  function hardMaxSide() {
    const api = LT();
    return typeof api.NAFNET_HARD_MAX_INPUT_SIDE === 'number' ? api.NAFNET_HARD_MAX_INPUT_SIDE : HARD_MAX_SIDE;
  }

  function hardMaxPixels() {
    const api = LT();
    return typeof api.NAFNET_HARD_MAX_INPUT_PIXELS === 'number'
      ? api.NAFNET_HARD_MAX_INPUT_PIXELS
      : HARD_MAX_INPUT_PIXELS;
  }

  function nafError(code, message, extra) {
    const err = new Error(message);
    err.code = code;
    if (extra) Object.assign(err, extra);
    return err;
  }

  /**
   * Owns (or wraps) the single NAFNet worker client used by AI Deblurring.
   * Independent of the Super-Resolution provider / worker / session.
   * @param {{client?:object, createClient?:()=>object, clientOptions?:object}} [options]
   */
  function createNafnetDeblurProvider(options) {
    const opts = options || {};
    let owned = null;

    function getClient() {
      if (opts.client) return opts.client;
      if (owned && !(owned.getState && owned.getState().disposed)) return owned;
      if (typeof opts.createClient === 'function') {
        owned = opts.createClient();
      } else if (typeof LT().createNafnetDeblurWorkerClient === 'function' && typeof root.Worker === 'function') {
        owned = LT().createNafnetDeblurWorkerClient(opts.clientOptions);
      } else {
        throw nafError(
          'WORKER_UNAVAILABLE',
          'AI Deblurring requires Web Worker support and nafnet-deblur-client.js; it never runs on the main thread.'
        );
      }
      return owned;
    }

    return {
      getClient: getClient,
      dispose: function () {
        if (owned) owned.dispose();
        owned = null;
      },
      getState: function () {
        const c = opts.client || owned;
        return c && typeof c.getState === 'function' ? c.getState() : null;
      },
    };
  }

  let sharedProvider = null;
  function getSharedNafnetDeblurProvider() {
    if (!sharedProvider) sharedProvider = createNafnetDeblurProvider();
    return sharedProvider;
  }

  function validateNafnetDeblurParams(input) {
    const src = input || {};
    const errors = [];
    for (const key of Object.keys(src)) {
      errors.push('Unknown parameter "' + key + '" for AI Deblurring.');
    }
    return errors.length ? { ok: false, errors: errors, params: null } : { ok: true, errors: [], params: {} };
  }

  function sizeCompatibility(imageInfo) {
    if (!imageInfo || !imageInfo.width || !imageInfo.height) {
      return { ok: false, reason: 'Image dimensions are required.' };
    }
    const w = Number(imageInfo.width);
    const h = Number(imageInfo.height);
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
      return { ok: false, reason: 'AI Deblurring requires positive integer dimensions.' };
    }
    const sideLimit = hardMaxSide();
    if (w > sideLimit || h > sideLimit) {
      return {
        ok: false,
        reason:
          'Image ' +
          w +
          'x' +
          h +
          ' exceeds the ' +
          sideLimit +
          ' px side limit for AI Deblurring.',
      };
    }
    if (w * h > hardMaxPixels()) {
      return {
        ok: false,
        reason:
          'Image ' +
          w +
          'x' +
          h +
          ' exceeds the ' +
          hardMaxPixels() +
          ' pixel limit for AI Deblurring.',
      };
    }
    return { ok: true };
  }

  function checkFrame(frame) {
    const w = frame && frame.width;
    const h = frame && frame.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
      throw nafError('INVALID_INPUT', 'AI Deblurring requires an image with positive integer dimensions.');
    }
    const sideLimit = hardMaxSide();
    if (w > sideLimit || h > sideLimit) {
      throw nafError(
        'INPUT_TOO_LARGE',
        'Image ' + w + 'x' + h + ' exceeds the ' + sideLimit + ' px side limit for AI Deblurring.'
      );
    }
    if (w * h > hardMaxPixels()) {
      throw nafError(
        'INPUT_TOO_LARGE',
        'Image ' + w + 'x' + h + ' exceeds the ' + hardMaxPixels() + ' pixel limit for AI Deblurring.'
      );
    }
  }

  function buildMeta(workerMeta, frame, requestId, startedAt) {
    const m = workerMeta || {};
    const meta = {
      methodId: METHOD_ID,
      requestId: requestId,
      modelId: m.modelId || null,
      modelSha256: m.modelSha256 || null,
      executionProvider: (m.executionProviders && m.executionProviders[0]) || m.executionProvider || null,
      original: { width: frame.width, height: frame.height },
      output: m.outputSize
        ? { width: m.outputSize[0], height: m.outputSize[1] }
        : m.output || null,
      durationMs: now() - startedAt,
      workerDurationMs: m.durationMs,
      timings: {
        preprocessMs: m.preprocessMs,
        inferenceMs: m.inferenceMs,
        postprocessMs: m.postprocessMs,
      },
      padding: m.padding || null,
      qualityGates: m.qualityGates || null,
      clipping: m.clipping || null,
      qualityNote: m.qualityNote || null,
      worker: m.worker || null,
    };
    if (m.failedStage) meta.failedStage = m.failedStage;
    if (m.causeCode) meta.causeCode = m.causeCode;
    return meta;
  }

  async function processNafnetDeblur(provider, frame, context) {
    const ctx = context || {};
    const startedAt = now();
    const report = typeof ctx.setStepMeta === 'function' ? ctx.setStepMeta : function () {};
    checkFrame(frame);
    if (ctx.signal && ctx.signal.aborted) {
      throw nafError('CANCELLED', 'AI Deblurring was cancelled before it started.');
    }

    const extra = ctx.nafnetDeblur || {};
    for (const key of Object.keys(extra)) {
      if (CONTEXT_OPTION_KEYS.indexOf(key) === -1) {
        throw nafError('INVALID_PARAMS', 'Unknown nafnetDeblur option "' + key + '".');
      }
    }
    if (extra.maxInputPixels != null) {
      const requested = Number(extra.maxInputPixels);
      if (!Number.isFinite(requested) || requested < 1 || requested > hardMaxPixels()) {
        throw nafError(
          'INVALID_PARAMS',
          'nafnetDeblur.maxInputPixels must be between 1 and ' + hardMaxPixels() + '.'
        );
      }
    }

    const client = provider.getClient();
    let requestId = null;
    const onProgress = typeof ctx.onProgress === 'function' ? ctx.onProgress : null;
    const emit = function (fields) {
      if (!onProgress) return;
      try {
        onProgress(
          Object.assign({ methodId: METHOD_ID, stepIndex: ctx.stepIndex || 0, requestId: requestId }, fields)
        );
      } catch (e) {
        // progress listeners must not affect processing
      }
    };

    // Input is never transferred: the client copies RGBA for the worker, source stays intact.
    const task = client.deblur(frame, {
      signal: ctx.signal,
      transferInput: false,
      timeoutMs: extra.timeoutMs,
      maxInputPixels: extra.maxInputPixels != null ? Number(extra.maxInputPixels) : hardMaxPixels(),
      onProgress: function (p) {
        if (p && p.requestId) requestId = p.requestId;
        const fields = { requestId: requestId };
        for (const key of PROGRESS_FIELDS) if (p && p[key] !== undefined) fields[key] = p[key];
        emit(fields);
      },
    });
    if (task && task.requestId) requestId = task.requestId;

    let result;
    try {
      result = await (task && task.promise ? task.promise : task);
    } catch (err) {
      const meta = { methodId: METHOD_ID, requestId: requestId, durationMs: now() - startedAt };
      if (err && err.causeCode) meta.causeCode = err.causeCode;
      report(meta);
      throw nafError((err && err.code) || 'NAFNET_FAILED', (err && err.message) || String(err));
    }

    const meta = buildMeta(result && result.meta, frame, requestId, startedAt);
    if (!result || !result.ok) {
      const first = (result && result.errors && result.errors[0]) || {};
      report(meta);
      throw nafError(
        first.code || 'NAFNET_FAILED',
        first.message || 'AI Deblurring failed.',
        first.code === 'NAFNET_QUALITY_REJECTED'
          ? { qualityGates: meta.qualityGates, clipping: meta.clipping }
          : undefined
      );
    }
    const image = result.image;
    if (!image || image.width !== frame.width || image.height !== frame.height) {
      report(meta);
      throw nafError('NAFNET_INVALID_OUTPUT', 'AI Deblurring output must match the source dimensions.');
    }
    meta.output = { width: image.width, height: image.height };
    report(meta);
    emit({ stage: 'complete', percent: 100 });
    return image;
  }

  /**
   * @param {object} registry
   * @param {{provider?:object}} [options] defaults to the shared provider (one worker per page)
   */
  function registerNafnetDeblurMethod(registry, options) {
    if (!registry) throw new Error('Registry is required to register AI Deblurring.');
    const provider = (options && options.provider) || getSharedNafnetDeblurProvider();
    registry.register({
      id: METHOD_ID,
      name: 'AI Deblurring',
      description: 'Neural motion deblurring using NAFNet-GoPro-width32 (verified ONNX, WASM).',
      category: 'deblurring',
      workerCapable: true,
      async: true,
      sourceOnly: true,
      preservesInput: true,
      limits: LIMITS,
      parameters: {},
      defaults: {},
      validateParams: validateNafnetDeblurParams,
      isCompatible: function (imageInfo) {
        return sizeCompatibility(imageInfo);
      },
      process: function (frame, params, context) {
        return processNafnetDeblur(provider, frame, context);
      },
    });
    return provider;
  }

  return {
    NAFNET_DEBLUR_METHOD_ID: METHOD_ID,
    NAFNET_DEBLUR_LIMITS: LIMITS,
    validateNafnetDeblurParams: validateNafnetDeblurParams,
    createNafnetDeblurProvider: createNafnetDeblurProvider,
    getSharedNafnetDeblurProvider: getSharedNafnetDeblurProvider,
    registerNafnetDeblurMethod: registerNafnetDeblurMethod,
  };
});
