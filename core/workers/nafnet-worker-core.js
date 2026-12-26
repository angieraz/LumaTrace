/**
 * LumaTrace — transport-agnostic host for the NAFNet deblur worker (Stage 5.2D).
 * One ORT runtime + one NAFNet session for the worker lifetime; one request at a time.
 *
 * Protocol:
 *   in : INIT   { config?: { ortModuleUrl?, wasmPaths?, modelUrl?, runtimeTimeoutMs?, sessionTimeoutMs? } }
 *        DEBLUR { frame: { width, height, buffer: ArrayBuffer(RGBA8) }, options?: { timeoutMs?, maxInputPixels? } }
 *        CANCEL { }  (requestId = request to cancel; hard-cancel is done by terminating the worker)
 *   out: PROGRESS { stage, percent? }
 *        SUCCESS  { kind: 'INIT', info } | { kind: 'DEBLUR', result }
 *        ERROR    { error: { code, message }, result? }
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

  const NAFNET_WORKER_PROTOCOL = 1;
  const INCOMING = ['INIT', 'DEBLUR', 'CANCEL'];
  const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
  const MAX_TIMEOUT_MS = 600000;
  const MAX_SIDE = 1024;
  const MAX_PIXELS = 1024 * 1024;
  const MAX_TRACKED_IDS = 1024;
  const INIT_CONFIG_KEYS = ['ortModuleUrl', 'wasmPaths', 'modelUrl', 'runtimeTimeoutMs', 'sessionTimeoutMs'];
  const DEBLUR_OPTION_KEYS = ['timeoutMs', 'maxInputPixels'];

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

  function checkTimeout(value, label) {
    if (value === undefined) return;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_TIMEOUT_MS) {
      throw protocolError('INVALID_MESSAGE', label + ' must be a number in (0, ' + MAX_TIMEOUT_MS + '].');
    }
  }

  function checkInteger(value, min, max, label) {
    if (value === undefined) return;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw protocolError('INVALID_MESSAGE', label + ' must be an integer in [' + min + ', ' + max + '].');
    }
  }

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
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && policy.origin && parsed.origin === policy.origin) {
      return;
    }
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

    checkKeys(msg, ['type', 'requestId', 'frame', 'options'], 'DEBLUR');
    const frame = msg.frame;
    if (!isPlainObject(frame)) throw protocolError('INVALID_INPUT', 'DEBLUR frame must be an object.');
    checkKeys(frame, ['width', 'height', 'buffer'], 'DEBLUR frame');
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
      throw protocolError(
        'INVALID_INPUT',
        'Frame buffer has ' + frame.buffer.byteLength + ' bytes; expected ' + w * h * 4 + ' (RGBA8).'
      );
    }
    const options = msg.options === undefined ? {} : msg.options;
    if (!isPlainObject(options)) throw protocolError('INVALID_MESSAGE', 'DEBLUR options must be an object.');
    checkKeys(options, DEBLUR_OPTION_KEYS, 'DEBLUR options');
    checkTimeout(options.timeoutMs, 'timeoutMs');
    checkInteger(options.maxInputPixels, 1, MAX_PIXELS, 'maxInputPixels');
    return { type: 'DEBLUR', requestId: msg.requestId, frame: frame, options: options };
  }

  function serializeError(err, fallbackCode) {
    return {
      code: (err && err.code) || fallbackCode,
      message: err && err.message ? err.message : String(err),
    };
  }

  function createNafnetWorkerHost(env) {
    if (!env || typeof env.post !== 'function') throw new Error('Worker host requires a post(message, transfer) function.');
    const LT = env.lumaTrace || root.LumaTrace || {};
    for (const name of ['ensureNafnetSession', 'deblurImageFrame', 'createFrameFromBuffer', 'getNafnetDeblurState']) {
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
      const msg = Object.assign({ type: type, requestId: requestId, protocol: NAFNET_WORKER_PROTOCOL }, payload || {});
      env.post(msg, transfer || []);
    }

    function track(id) {
      if (seenIds.has(id)) throw protocolError('DUPLICATE_REQUEST_ID', 'Request id already used: ' + id);
      seenIds.add(id);
      if (seenIds.size > MAX_TRACKED_IDS) seenIds.delete(seenIds.values().next().value);
    }

    async function handleInit(msg) {
      track(msg.requestId);
      if (initPromise) {
        await initPromise;
        post('SUCCESS', msg.requestId, { kind: 'INIT', info: initInfo });
        return;
      }
      initPromise = (async function () {
        post('PROGRESS', msg.requestId, { stage: 'initialize', percent: 0 });
        const cfg = msg.config || {};
        const sessionOpts = {
          runtime: {
            moduleUrl: cfg.ortModuleUrl,
            wasmPaths: cfg.wasmPaths,
            timeoutMs: cfg.runtimeTimeoutMs,
            numThreads: 1,
          },
          modelUrl: cfg.modelUrl,
          timeoutMs: cfg.sessionTimeoutMs,
          fetchModel: env.fetchModel,
        };
        await LT.ensureNafnetSession(sessionOpts);
        stats.sessionLoads += 1;
        const st = LT.getNafnetDeblurState();
        initInfo = Object.assign({ protocol: NAFNET_WORKER_PROTOCOL }, st.sessionInfo || {});
        post('PROGRESS', msg.requestId, { stage: 'initialize', percent: 100 });
        return initInfo;
      })();
      try {
        const info = await initPromise;
        post('SUCCESS', msg.requestId, { kind: 'INIT', info: info });
      } catch (err) {
        initPromise = null;
        initInfo = null;
        post('ERROR', msg.requestId, {
          error: serializeError(err, 'WORKER_INIT_FAILED'),
        });
      }
    }

    async function handleDeblur(msg) {
      track(msg.requestId);
      if (!initPromise) throw protocolError('NOT_INITIALIZED', 'Call INIT before DEBLUR.');
      await initPromise;
      if (cancelled.has(msg.requestId)) {
        cancelled.delete(msg.requestId);
        post('ERROR', msg.requestId, { error: { code: 'CANCELLED', message: 'NAFNet request was cancelled.' } });
        return;
      }

      post('PROGRESS', msg.requestId, { stage: 'preprocess', percent: 5 });
      const rgba = new Uint8ClampedArray(msg.frame.buffer);
      const frame = LT.createFrameFromBuffer(msg.frame.width, msg.frame.height, rgba);
      post('PROGRESS', msg.requestId, { stage: 'inference', percent: 15 });

      const result = await LT.deblurImageFrame(frame, {
        assumeMainThread: false,
        timeoutMs: msg.options && msg.options.timeoutMs,
        maxInputPixels: msg.options && msg.options.maxInputPixels,
        session: {}, // already initialized
      });

      if (cancelled.has(msg.requestId)) {
        cancelled.delete(msg.requestId);
        post('ERROR', msg.requestId, {
          error: { code: 'CANCELLED', message: 'NAFNet request was cancelled.' },
          result: result && result.ok === false ? result : undefined,
        });
        return;
      }

      if (!result.ok) {
        stats.requestsFailed += 1;
        post('ERROR', msg.requestId, {
          error: serializeError((result.errors && result.errors[0]) || { code: 'NAFNET_FAILED', message: 'Deblur failed.' }, 'NAFNET_FAILED'),
          result: result,
        });
        return;
      }

      stats.requestsProcessed += 1;
      post('PROGRESS', msg.requestId, { stage: 'complete', percent: 100 });
      const image = result.image;
      const buffer = image.data.buffer.slice(
        image.data.byteOffset,
        image.data.byteOffset + image.data.byteLength
      );
      const serialized = Object.assign({}, result, {
        image: { kind: 'buffer', width: image.width, height: image.height, buffer: buffer },
      });
      post('SUCCESS', msg.requestId, { kind: 'DEBLUR', result: serialized }, [buffer]);
    }

    function handleMessage(raw) {
      let msg;
      try {
        msg = validateIncoming(raw, policy);
      } catch (err) {
        const id = raw && raw.requestId;
        if (isValidRequestId(id)) {
          post('ERROR', id, { error: serializeError(err, 'INVALID_MESSAGE') });
        }
        return;
      }

      if (msg.type === 'CANCEL') {
        cancelled.add(msg.requestId);
        return;
      }

      queue = queue
        .then(function () {
          if (msg.type === 'INIT') return handleInit(msg);
          return handleDeblur(msg);
        })
        .catch(function (err) {
          stats.requestsFailed += 1;
          post('ERROR', msg.requestId, { error: serializeError(err, 'NAFNET_FAILED') });
        });
    }

    return {
      handleMessage: handleMessage,
      getStats: function () {
        return Object.assign({}, stats);
      },
      NAFNET_WORKER_PROTOCOL: NAFNET_WORKER_PROTOCOL,
    };
  }

  return {
    createNafnetWorkerHost: createNafnetWorkerHost,
    validateNafnetWorkerMessage: validateIncoming,
    NAFNET_WORKER_PROTOCOL: NAFNET_WORKER_PROTOCOL,
  };
});
