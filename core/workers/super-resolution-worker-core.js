/**
 * LumaTrace — transport-agnostic host for the Real-ESRGAN ×4 worker (Stage 4.2C).
 * Runs inside a dedicated worker (browser module Worker or Node worker_threads).
 * Owns one runtime + one verified model session for the worker's lifetime and processes
 * one request at a time. Uses the existing ONNX Runtime adapter and frame adapter unchanged.
 *
 * Protocol (all messages carry `type` and `requestId`):
 *   in : INIT    { config?: { ortModuleUrl?, wasmPaths?, modelUrl?, runtimeTimeoutMs?, sessionTimeoutMs? } }
 *        UPSCALE { frame: { width, height, buffer: ArrayBuffer(RGBA8) },
 *                  options?: { timeoutMs? (per tile), maxInputPixels?, tileSize?, tileOverlap? } }
 *        CANCEL  { }  (requestId = the request to cancel; cooperative, see below)
 *   out: PROGRESS { stage, totalTiles?, completedTiles?, currentTile?, percent? }
 *        SUCCESS  { kind: 'INIT', info } | { kind: 'UPSCALE', result }  (result.image.buffer is transferred)
 *        ERROR    { error: { code, message }, result? }  (result = ProcessingResult with ok=false)
 *
 * Images are processed tile by tile (super-resolution-tiling.js). CANCEL is honoured before
 * the next tile starts; a cancelled request always ends with ERROR CANCELLED, never SUCCESS.
 * A tile's WASM inference is synchronous and cannot be interrupted from inside the worker;
 * the main thread terminates the worker when it cannot wait for the tile to finish.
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

  const SR_WORKER_PROTOCOL = 1;
  const MESSAGE_TYPES = Object.freeze({
    INIT: 'INIT',
    UPSCALE: 'UPSCALE',
    CANCEL: 'CANCEL',
    PROGRESS: 'PROGRESS',
    SUCCESS: 'SUCCESS',
    ERROR: 'ERROR',
  });
  const INCOMING = ['INIT', 'UPSCALE', 'CANCEL'];
  const OUTGOING = ['PROGRESS', 'SUCCESS', 'ERROR'];
  const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
  const MAX_TIMEOUT_MS = 600000;
  const MAX_SIDE = 2048;
  const MAX_PIXELS = 1024 * 1024;
  const MAX_TRACKED_IDS = 1024;
  const INIT_CONFIG_KEYS = ['ortModuleUrl', 'wasmPaths', 'modelUrl', 'runtimeTimeoutMs', 'sessionTimeoutMs'];
  const UPSCALE_OPTION_KEYS = ['timeoutMs', 'maxInputPixels', 'tileSize', 'tileOverlap'];
  const PROGRESS_FIELDS = ['stage', 'totalTiles', 'completedTiles', 'currentTile', 'percent'];

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof ArrayBuffer);
  }

  function protocolError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function isValidRequestId(id) {
    return typeof id === 'string' && REQUEST_ID_PATTERN.test(id);
  }

  function checkKeys(obj, allowed, label) {
    for (const key of Object.keys(obj)) {
      if (allowed.indexOf(key) === -1) throw protocolError('INVALID_MESSAGE', label + ' has unknown field "' + key + '".');
    }
  }

  function checkInteger(value, min, max, label) {
    if (value === undefined) return;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw protocolError('INVALID_MESSAGE', label + ' must be an integer in [' + min + ', ' + max + '].');
    }
  }

  function checkTimeout(value, label) {
    if (value === undefined) return;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_TIMEOUT_MS) {
      throw protocolError('INVALID_MESSAGE', label + ' must be a number in (0, ' + MAX_TIMEOUT_MS + '].');
    }
  }

  /**
   * Asset URLs must resolve locally: relative/root-relative paths, the worker's own origin,
   * or file: URLs when the host allows them (Node). Anything else (e.g. a CDN) is refused.
   */
  function assertLocalUrl(url, label, policy) {
    if (url === undefined) return;
    if (typeof url !== 'string' || !url || url.length > 2048) {
      throw protocolError('INVALID_CONFIG', label + ' must be a non-empty string.');
    }
    if (url.startsWith('//')) throw protocolError('INVALID_CONFIG', label + ' must not be protocol-relative.');
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return;
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      throw protocolError('INVALID_CONFIG', label + ' is not a valid URL.');
    }
    if (parsed.protocol === 'file:' && policy.allowFileUrls) return;
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && policy.origin && parsed.origin === policy.origin) return;
    throw protocolError('INVALID_CONFIG', label + ' must be a local asset URL; got ' + parsed.origin + '.');
  }

  function validateIncoming(msg, policy) {
    if (!isPlainObject(msg)) throw protocolError('INVALID_MESSAGE', 'Message must be an object.');
    if (INCOMING.indexOf(msg.type) === -1) {
      throw protocolError('INVALID_MESSAGE', 'Unsupported message type: ' + String(msg.type));
    }
    if (!isValidRequestId(msg.requestId)) throw protocolError('INVALID_MESSAGE', 'Message requestId is missing or invalid.');

    if (msg.type === 'INIT') {
      checkKeys(msg, ['type', 'requestId', 'config'], 'INIT');
      const config = msg.config === undefined ? {} : msg.config;
      if (!isPlainObject(config)) throw protocolError('INVALID_MESSAGE', 'INIT config must be an object.');
      checkKeys(config, INIT_CONFIG_KEYS, 'INIT config');
      assertLocalUrl(config.ortModuleUrl, 'ortModuleUrl', policy);
      assertLocalUrl(config.wasmPaths, 'wasmPaths', policy);
      assertLocalUrl(config.modelUrl, 'modelUrl', policy);
      checkTimeout(config.runtimeTimeoutMs, 'runtimeTimeoutMs');
      checkTimeout(config.sessionTimeoutMs, 'sessionTimeoutMs');
      return { type: 'INIT', requestId: msg.requestId, config: config };
    }

    if (msg.type === 'CANCEL') {
      checkKeys(msg, ['type', 'requestId'], 'CANCEL');
      return { type: 'CANCEL', requestId: msg.requestId };
    }

    checkKeys(msg, ['type', 'requestId', 'frame', 'options'], 'UPSCALE');
    const frame = msg.frame;
    if (!isPlainObject(frame)) throw protocolError('INVALID_INPUT', 'UPSCALE frame must be an object.');
    checkKeys(frame, ['width', 'height', 'buffer'], 'UPSCALE frame');
    const w = frame.width;
    const h = frame.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
      throw protocolError('INVALID_INPUT', 'Frame width and height must be positive integers.');
    }
    if (w > MAX_SIDE || h > MAX_SIDE) {
      throw protocolError('INPUT_TOO_LARGE', 'Frame ' + w + 'x' + h + ' exceeds ' + MAX_SIDE + 'px per side.');
    }
    if (w * h > MAX_PIXELS) {
      throw protocolError('INPUT_TOO_LARGE', 'Frame ' + w + 'x' + h + ' exceeds the ' + MAX_PIXELS + ' pixel limit.');
    }
    if (!(frame.buffer instanceof ArrayBuffer)) throw protocolError('INVALID_INPUT', 'Frame buffer must be an ArrayBuffer.');
    if (frame.buffer.byteLength !== w * h * 4) {
      throw protocolError('INVALID_INPUT', 'Frame buffer has ' + frame.buffer.byteLength + ' bytes; expected ' + w * h * 4 + ' (RGBA8).');
    }
    const options = msg.options === undefined ? {} : msg.options;
    if (!isPlainObject(options)) throw protocolError('INVALID_MESSAGE', 'UPSCALE options must be an object.');
    checkKeys(options, UPSCALE_OPTION_KEYS, 'UPSCALE options');
    checkTimeout(options.timeoutMs, 'timeoutMs');
    checkInteger(options.maxInputPixels, 1, MAX_PIXELS, 'maxInputPixels');
    checkInteger(options.tileSize, 32, 256, 'tileSize');
    checkInteger(options.tileOverlap, 0, 96, 'tileOverlap');
    return { type: 'UPSCALE', requestId: msg.requestId, frame: frame, options: options };
  }

  function srCode(err, fallback) {
    return err && typeof err.code === 'string' && /^SR_/.test(err.code) ? err.code : fallback;
  }

  function serializeError(err, fallbackCode) {
    return {
      code: (err && err.code) || fallbackCode,
      message: err && err.message ? err.message : String(err),
    };
  }

  /**
   * @param {{post:(msg:object, transfer?:ArrayBuffer[])=>void, lumaTrace?:object,
   *   origin?:string|null, allowFileUrls?:boolean,
   *   fetchModel?:(url:string)=>Promise<ArrayBuffer>}} env
   */
  function createSuperResolutionWorkerHost(env) {
    if (!env || typeof env.post !== 'function') throw new Error('Worker host requires a post(message, transfer) function.');
    const LT = env.lumaTrace || root.LumaTrace || {};
    for (const name of ['ensureOrtRuntime', 'ensureSuperResolutionSession', 'getSuperResolutionState', 'upscaleImageFrameX4Tiled', 'createFrameFromBuffer']) {
      if (typeof LT[name] !== 'function') throw new Error('Worker host dependency missing: ' + name);
    }
    const policy = { origin: env.origin || null, allowFileUrls: !!env.allowFileUrls };

    let initPromise = null;
    let initInfo = null;
    let queue = Promise.resolve();
    const seenIds = new Set();
    const cancelled = new Set();
    const stats = { sessionLoads: 0, requestsProcessed: 0, requestsFailed: 0 };

    function post(type, requestId, payload, transfer) {
      const msg = Object.assign({ type: type, requestId: requestId, protocol: SR_WORKER_PROTOCOL }, payload || {});
      env.post(msg, transfer || []);
    }

    function track(id) {
      if (seenIds.has(id)) throw protocolError('DUPLICATE_REQUEST_ID', 'Request id already used: ' + id);
      seenIds.add(id);
      if (seenIds.size > MAX_TRACKED_IDS) seenIds.delete(seenIds.values().next().value);
    }

    function ensureInit(config) {
      if (initPromise) return initPromise;
      const cfg = config || {};
      const runtime = {
        moduleUrl: cfg.ortModuleUrl,
        wasmPaths: cfg.wasmPaths,
        numThreads: 1,
        timeoutMs: cfg.runtimeTimeoutMs,
      };
      initPromise = (async function () {
        try {
          await LT.ensureOrtRuntime(runtime);
        } catch (err) {
          throw protocolError(srCode(err, 'RUNTIME_INIT_FAILED'), 'ONNX Runtime initialization failed: ' + err.message);
        }
        try {
          await LT.ensureSuperResolutionSession({
            runtime: runtime,
            modelUrl: cfg.modelUrl,
            fetchModel: env.fetchModel,
            executionProviders: ['wasm'],
            timeoutMs: cfg.sessionTimeoutMs,
          });
        } catch (err) {
          throw protocolError(srCode(err, 'MODEL_LOAD_FAILED'), 'Model loading failed: ' + err.message);
        }
        stats.sessionLoads += 1;
        const st = LT.getSuperResolutionState();
        initInfo = {
          modelId: LT.SR_MODEL ? LT.SR_MODEL.id : null,
          sha256: st.sessionInfo && st.sessionInfo.sha256,
          inputNames: st.sessionInfo && st.sessionInfo.inputNames,
          outputNames: st.sessionInfo && st.sessionInfo.outputNames,
          executionProviders: st.sessionInfo && st.sessionInfo.executionProviders,
          sessionCreateMs: st.sessionInfo && st.sessionInfo.sessionCreateMs,
          ortVersion: LT.ORT_RUNTIME ? LT.ORT_RUNTIME.version : null,
        };
        return initInfo;
      })();
      initPromise.catch(function () {
        initPromise = null;
      });
      return initPromise;
    }

    async function handleInit(msg) {
      post('PROGRESS', msg.requestId, { stage: 'initializing' });
      const reused = !!initInfo;
      try {
        const info = await ensureInit(msg.config);
        post('SUCCESS', msg.requestId, { kind: 'INIT', info: Object.assign({ reused: reused }, info), worker: Object.assign({}, stats) });
      } catch (err) {
        post('ERROR', msg.requestId, { error: serializeError(err, 'WORKER_INIT_FAILED') });
      }
    }

    async function handleUpscale(msg) {
      const id = msg.requestId;
      if (cancelled.delete(id)) {
        post('ERROR', id, { error: { code: 'CANCELLED', message: 'Request was cancelled before processing.' } });
        return;
      }
      if (!initPromise && !initInfo) {
        stats.requestsFailed += 1;
        post('ERROR', id, { error: { code: 'NOT_INITIALIZED', message: 'Send INIT before UPSCALE.' } });
        return;
      }
      try {
        await (initPromise || Promise.resolve(initInfo));
      } catch (err) {
        stats.requestsFailed += 1;
        post('ERROR', id, { error: serializeError(err, 'WORKER_INIT_FAILED') });
        return;
      }
      if (cancelled.delete(id)) {
        post('ERROR', id, { error: { code: 'CANCELLED', message: 'Request was cancelled before inference.' } });
        return;
      }

      let frame = LT.createFrameFromBuffer(msg.frame.width, msg.frame.height, new Uint8ClampedArray(msg.frame.buffer));
      msg.frame = null;
      let result;
      try {
        result = await LT.upscaleImageFrameX4Tiled(frame, {
          timeoutMs: msg.options.timeoutMs,
          maxInputPixels: msg.options.maxInputPixels,
          tileSize: msg.options.tileSize,
          overlap: msg.options.tileOverlap,
          shouldCancel: function () {
            return cancelled.has(id);
          },
          onProgress: function (p) {
            const payload = {};
            for (const key of PROGRESS_FIELDS) if (p[key] !== undefined) payload[key] = p[key];
            post('PROGRESS', id, payload);
          },
        });
      } catch (err) {
        stats.requestsFailed += 1;
        post('ERROR', id, { error: serializeError(err, 'INTERNAL_ERROR') });
        return;
      } finally {
        frame = null;
      }

      const cancelledResult = result && !result.ok && result.errors && result.errors[0] && result.errors[0].code === 'CANCELLED';
      if (cancelled.delete(id) || cancelledResult) {
        result = null;
        post('ERROR', id, { error: { code: 'CANCELLED', message: 'Request was cancelled; partial output discarded.' } });
        return;
      }
      if (!result || !result.ok) {
        stats.requestsFailed += 1;
        const first = result && result.errors && result.errors[0];
        post('ERROR', id, { error: serializeError(first || null, 'SR_FAILED'), result: result, worker: Object.assign({}, stats) });
        return;
      }

      stats.requestsProcessed += 1;
      const image = result.image;
      let pixels = image.data;
      if (pixels.byteOffset !== 0 || pixels.byteLength !== pixels.buffer.byteLength) pixels = pixels.slice();
      const buffer = pixels.buffer;
      const transferable = Object.assign({}, result, {
        image: { kind: 'buffer', width: image.width, height: image.height, buffer: buffer },
      });
      result = null;
      post('SUCCESS', id, { kind: 'UPSCALE', result: transferable, worker: Object.assign({}, stats) }, [buffer]);
    }

    function handleMessage(raw) {
      let msg;
      try {
        msg = validateIncoming(raw, policy);
        if (msg.type !== 'CANCEL') track(msg.requestId);
      } catch (err) {
        const id = raw && isValidRequestId(raw.requestId) ? raw.requestId : null;
        post('ERROR', id, { error: serializeError(err, 'INVALID_MESSAGE') });
        return;
      }

      if (msg.type === 'CANCEL') {
        cancelled.add(msg.requestId);
        if (cancelled.size > MAX_TRACKED_IDS) cancelled.delete(cancelled.values().next().value);
        return;
      }
      const task = msg.type === 'INIT' ? handleInit.bind(null, msg) : handleUpscale.bind(null, msg);
      queue = queue.then(task, task).catch(function (err) {
        post('ERROR', msg.requestId, { error: serializeError(err, 'INTERNAL_ERROR') });
      });
    }

    return {
      handleMessage: handleMessage,
      getStats: function () {
        return Object.assign({ initialized: !!initInfo }, stats);
      },
    };
  }

  return {
    SR_WORKER_PROTOCOL: SR_WORKER_PROTOCOL,
    SR_WORKER_MESSAGE_TYPES: MESSAGE_TYPES,
    SR_WORKER_OUTGOING_TYPES: OUTGOING,
    isValidSrRequestId: isValidRequestId,
    validateSrWorkerMessage: validateIncoming,
    createSuperResolutionWorkerHost: createSuperResolutionWorkerHost,
  };
});
