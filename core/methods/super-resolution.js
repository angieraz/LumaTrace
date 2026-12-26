/**
 * LumaTrace — AI Upscale ×4 (Real-ESRGAN general-x4v3) as a registered enhancement method.
 *
 * Runs only through the Super-Resolution Worker client (core/workers/super-resolution-client.js):
 * no inference on the calling thread, one worker and one ONNX session per provider, verified
 * tiling (256 px tiles, 32 px halo) applied by the worker. process() returns a Promise, so the
 * pipeline/engine return Promise<ProcessingResult> for plans containing this method.
 *
 * Pipeline context fields used:
 *   onProgress(event)   { methodId, stepIndex, requestId, stage, totalTiles, completedTiles, currentTile, percent }
 *   signal              AbortSignal — cooperative cancel between tiles (worker terminated after grace)
 *   superResolution     { timeoutMs?, inferenceTimeoutMs? } — request and per-tile time budgets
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

  const METHOD_ID = 'ai-upscale-x4';
  const SCALE = 4;
  // Must match the worker host / tiling limits (asserted in tests/run-tests.mjs).
  const LIMITS = Object.freeze({ maxInputSide: 2048, maxInputPixels: 1024 * 1024 });
  const CONTEXT_OPTION_KEYS = ['timeoutMs', 'inferenceTimeoutMs'];
  const PROGRESS_FIELDS = ['stage', 'totalTiles', 'completedTiles', 'currentTile', 'percent'];

  function LT() {
    return root.LumaTrace || {};
  }

  function now() {
    return root.performance && root.performance.now ? root.performance.now() : Date.now();
  }

  function srError(code, message, extra) {
    const err = new Error(message);
    err.code = code;
    if (extra) Object.assign(err, extra);
    return err;
  }

  /**
   * Owns (or wraps) the single worker client used by AI Upscale.
   * @param {{client?:object, createClient?:()=>object, clientOptions?:object}} [options]
   *   client        — externally owned client (never disposed by the provider)
   *   createClient  — factory for a provider-owned client
   */
  function createSuperResolutionProvider(options) {
    const opts = options || {};
    let owned = null;

    function getClient() {
      if (opts.client) return opts.client;
      if (owned && !owned.getState().disposed) return owned;
      if (typeof opts.createClient === 'function') {
        owned = opts.createClient();
      } else if (typeof LT().createSuperResolutionWorkerClient === 'function' && typeof root.Worker === 'function') {
        owned = LT().createSuperResolutionWorkerClient(opts.clientOptions);
      } else {
        throw srError('WORKER_UNAVAILABLE', 'AI Upscale requires Web Worker support and super-resolution-client.js; it never runs on the main thread.');
      }
      return owned;
    }

    return {
      getClient: getClient,
      /** Terminates a provider-owned worker; the next request lazily creates a new one. */
      dispose: function () {
        if (owned) owned.dispose();
        owned = null;
      },
      getState: function () {
        const c = opts.client || owned;
        return c ? c.getState() : null;
      },
    };
  }

  let sharedProvider = null;
  function getSharedSuperResolutionProvider() {
    if (!sharedProvider) sharedProvider = createSuperResolutionProvider();
    return sharedProvider;
  }

  function validateAiUpscaleParams(input) {
    const src = input || {};
    const errors = [];
    for (const key of Object.keys(src)) {
      if (key !== 'scale') errors.push('Unknown parameter "' + key + '" for AI Upscale ×4.');
    }
    const scale = src.scale == null ? SCALE : Number(src.scale);
    if (scale !== SCALE) errors.push('AI Upscale ×4 only supports scale 4.');
    return errors.length ? { ok: false, errors: errors, params: null } : { ok: true, errors: [], params: { scale: SCALE } };
  }

  function checkFrame(frame) {
    const w = frame && frame.width;
    const h = frame && frame.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
      throw srError('INVALID_INPUT', 'AI Upscale requires an image with positive integer dimensions.');
    }
    if (w > LIMITS.maxInputSide || h > LIMITS.maxInputSide) {
      throw srError('INPUT_TOO_LARGE', 'Image ' + w + 'x' + h + ' exceeds ' + LIMITS.maxInputSide + ' px per side for AI Upscale ×4.');
    }
    if (w * h > LIMITS.maxInputPixels) {
      throw srError('INPUT_TOO_LARGE', 'Image ' + w + 'x' + h + ' exceeds the ' + LIMITS.maxInputPixels + ' pixel limit for AI Upscale ×4.');
    }
  }

  function buildMeta(workerMeta, frame, requestId, startedAt) {
    const m = workerMeta || {};
    const t = m.tiling || {};
    const meta = {
      methodId: METHOD_ID,
      requestId: requestId,
      modelId: m.modelId || null,
      modelSha256: m.modelSha256 || null,
      executionProvider: m.executionProvider || null,
      scale: SCALE,
      original: { width: frame.width, height: frame.height },
      output: m.output || null,
      durationMs: now() - startedAt,
      workerDurationMs: m.durationMs,
      tileCount: t.totalTiles,
      tileSize: t.tileSize,
      overlap: t.overlap,
      tiling: m.tiling || null,
      timings: m.timings || null,
      alpha: m.alpha,
      grayscale: m.grayscale,
      worker: m.worker || null,
    };
    if (m.failedStage) meta.failedStage = m.failedStage;
    return meta;
  }

  async function processAiUpscale(provider, frame, context) {
    const ctx = context || {};
    const startedAt = now();
    const report = typeof ctx.setStepMeta === 'function' ? ctx.setStepMeta : function () {};
    checkFrame(frame);
    if (ctx.signal && ctx.signal.aborted) throw srError('CANCELLED', 'AI Upscale was cancelled before it started.');

    const extra = ctx.superResolution || {};
    for (const key of Object.keys(extra)) {
      if (CONTEXT_OPTION_KEYS.indexOf(key) === -1) throw srError('INVALID_PARAMS', 'Unknown superResolution option "' + key + '".');
    }
    const client = provider.getClient();
    let task = null;
    const onProgress = typeof ctx.onProgress === 'function' ? ctx.onProgress : null;
    const emit = function (fields) {
      if (!onProgress) return;
      try {
        onProgress(Object.assign({ methodId: METHOD_ID, stepIndex: ctx.stepIndex || 0, requestId: task && task.requestId }, fields));
      } catch (e) {
        // progress listeners must not affect processing
      }
    };

    // The input is never transferred: the client makes the single RGBA copy sent to the worker,
    // so the caller's frame stays intact (the pipeline does not clone for preservesInput methods).
    task = client.upscale(frame, {
      signal: ctx.signal,
      transferInput: false,
      timeoutMs: extra.timeoutMs,
      inferenceTimeoutMs: extra.inferenceTimeoutMs,
      onProgress: function (p) {
        const fields = { requestId: p.requestId };
        for (const key of PROGRESS_FIELDS) if (p[key] !== undefined) fields[key] = p[key];
        emit(fields);
      },
    });

    let result;
    try {
      result = await task.promise;
    } catch (err) {
      const meta = { methodId: METHOD_ID, requestId: task.requestId, durationMs: now() - startedAt };
      if (err && err.causeCode) meta.causeCode = err.causeCode;
      report(meta);
      throw srError((err && err.code) || 'SR_FAILED', (err && err.message) || String(err));
    }

    const meta = buildMeta(result && result.meta, frame, task.requestId, startedAt);
    if (!result || !result.ok) {
      const first = (result && result.errors && result.errors[0]) || {};
      report(meta);
      throw srError(first.code || 'SR_FAILED', first.message || 'AI Upscale failed.');
    }
    const image = result.image;
    if (!image || image.width !== frame.width * SCALE || image.height !== frame.height * SCALE) {
      report(meta);
      throw srError('SR_INVALID_OUTPUT', 'AI Upscale output is not exactly ×4.');
    }
    meta.output = { width: image.width, height: image.height };
    report(meta);
    emit({ stage: 'complete', totalTiles: meta.tileCount, completedTiles: meta.tileCount, percent: 100 });
    return image;
  }

  /**
   * @param {object} registry
   * @param {{provider?:object}} [options] defaults to the shared provider (one worker per page)
   */
  function registerSuperResolutionMethod(registry, options) {
    if (!registry) throw new Error('Registry is required to register AI Upscale ×4.');
    const provider = (options && options.provider) || getSharedSuperResolutionProvider();
    registry.register({
      id: METHOD_ID,
      name: 'AI Upscale ×4',
      description: 'Neural image upscaling using Real-ESRGAN general-x4v3.',
      category: 'Super Resolution',
      workerCapable: true,
      async: true,
      sourceOnly: true,
      preservesInput: true,
      scale: SCALE,
      limits: LIMITS,
      parameters: {
        scale: { type: 'integer', min: SCALE, max: SCALE, default: SCALE, allowed: [SCALE], label: 'Scale' },
      },
      defaults: { scale: SCALE },
      validateParams: validateAiUpscaleParams,
      isCompatible: function (imageInfo) {
        if (!imageInfo || !imageInfo.width || !imageInfo.height) {
          return { ok: false, reason: 'Image dimensions are required.' };
        }
        return { ok: true };
      },
      process: function (frame, params, context) {
        return processAiUpscale(provider, frame, context);
      },
    });
    return provider;
  }

  return {
    AI_UPSCALE_METHOD_ID: METHOD_ID,
    AI_UPSCALE_LIMITS: LIMITS,
    validateAiUpscaleParams: validateAiUpscaleParams,
    createSuperResolutionProvider: createSuperResolutionProvider,
    getSharedSuperResolutionProvider: getSharedSuperResolutionProvider,
    registerSuperResolutionMethod: registerSuperResolutionMethod,
  };
});
