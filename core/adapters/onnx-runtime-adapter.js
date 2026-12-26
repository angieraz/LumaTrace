/**
 * LumaTrace — ONNX Runtime Web adapter for Real-ESRGAN general-x4v3 (Stage 4.2A).
 * Infrastructure only: not registered in the enhancement engine and not loaded by the UI.
 * One runtime import and one verified session per process; never reloads a ready model.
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

  const SR_MODEL = Object.freeze({
    id: 'realesr-general-x4v3',
    url: '/vendor/models/realesr-general-x4v3/realesr-general-x4v3.onnx',
    sha256: '1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112',
    byteLength: 4866417,
    inputName: 'input',
    outputName: 'output',
    scale: 4,
    channels: 3,
  });

  const ORT_RUNTIME = Object.freeze({
    version: '1.31.1',
    moduleUrl: '/vendor/onnxruntime/ort.wasm.min.mjs',
    wasmPaths: '/vendor/onnxruntime/',
  });

  const DEFAULT_RUNTIME_TIMEOUT_MS = 30000;
  const DEFAULT_SESSION_TIMEOUT_MS = 60000;
  const DEFAULT_INFERENCE_TIMEOUT_MS = 120000;
  // Keeps synthetic/verification inputs bounded until tiling exists (Stage 4.2B+).
  const MAX_INPUT_SIDE = 512;

  let ort = null;
  let runtimePromise = null;
  let session = null;
  let sessionPromise = null;
  let sessionInfo = null;
  let lastError = null;
  let state = 'idle'; // idle | loading-runtime | loading-model | ready | error

  function timeoutError(label, ms) {
    const err = new Error(label + ' timed out after ' + ms + 'ms.');
    err.code = 'SR_TIMEOUT';
    return err;
  }

  function withTimeout(promise, ms, label) {
    if (!(ms > 0) || !Number.isFinite(ms)) {
      return Promise.reject(new Error('Invalid timeout for ' + label + ': ' + ms));
    }
    let timer = null;
    const timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        reject(timeoutError(label, ms));
      }, ms);
    });
    return Promise.race([Promise.resolve(promise), timeout]).finally(function () {
      clearTimeout(timer);
    });
  }

  function toHex(buffer) {
    const bytes = new Uint8Array(buffer);
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
      out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  async function sha256Hex(bytes) {
    const subtle = root.crypto && root.crypto.subtle;
    if (!subtle) {
      throw new Error('crypto.subtle is unavailable; cannot verify model integrity.');
    }
    return toHex(await subtle.digest('SHA-256', bytes));
  }

  function getSuperResolutionState() {
    return {
      state: state,
      ready: state === 'ready',
      error: lastError,
      runtimeLoaded: !!ort,
      sessionInfo: sessionInfo,
    };
  }

  /**
   * @param {{moduleUrl?:string, wasmPaths?:string, numThreads?:number, timeoutMs?:number,
   *   importer?:(url:string)=>Promise<object>}} [options]
   */
  function ensureOrtRuntime(options) {
    if (ort) return Promise.resolve(ort);
    if (runtimePromise) return runtimePromise;

    const opts = options || {};
    const moduleUrl = opts.moduleUrl || ORT_RUNTIME.moduleUrl;
    const importer =
      opts.importer ||
      function (url) {
        return import(url);
      };
    const timeoutMs = opts.timeoutMs || DEFAULT_RUNTIME_TIMEOUT_MS;

    state = 'loading-runtime';
    lastError = null;
    runtimePromise = withTimeout(importer(moduleUrl), timeoutMs, 'ONNX Runtime import')
      .then(function (mod) {
        const api = mod && (mod.InferenceSession ? mod : mod.default);
        if (!api || !api.InferenceSession || !api.Tensor || !api.env) {
          throw new Error('ONNX Runtime module does not expose InferenceSession/Tensor/env.');
        }
        api.env.wasm.wasmPaths = opts.wasmPaths || ORT_RUNTIME.wasmPaths;
        api.env.wasm.numThreads = opts.numThreads || 1;
        api.env.wasm.proxy = false;
        ort = api;
        return api;
      })
      .catch(function (err) {
        state = 'error';
        lastError = err.message;
        runtimePromise = null;
        throw err;
      });
    return runtimePromise;
  }

  function describeMetadata(list) {
    return (list || []).map(function (m) {
      return {
        name: m.name,
        isTensor: m.isTensor,
        type: m.type,
        shape: m.shape ? m.shape.slice() : undefined,
      };
    });
  }

  function inspectSession(s) {
    return {
      inputNames: s.inputNames.slice(),
      outputNames: s.outputNames.slice(),
      inputMetadata: describeMetadata(s.inputMetadata),
      outputMetadata: describeMetadata(s.outputMetadata),
    };
  }

  function assertModelContract(info) {
    if (info.inputNames.length !== 1 || info.inputNames[0] !== SR_MODEL.inputName) {
      throw new Error('Unexpected model inputs: ' + JSON.stringify(info.inputNames));
    }
    if (info.outputNames.length !== 1 || info.outputNames[0] !== SR_MODEL.outputName) {
      throw new Error('Unexpected model outputs: ' + JSON.stringify(info.outputNames));
    }
    const input = info.inputMetadata[0];
    if (input && input.isTensor && input.type && input.type !== 'float32') {
      throw new Error('Unexpected model input type: ' + input.type);
    }
  }

  /**
   * Loads and verifies the model once. Subsequent calls return the same session.
   * @param {{modelBytes?:Uint8Array, modelUrl?:string, fetchModel?:(url:string)=>Promise<ArrayBuffer>,
   *   expectedSha256?:string, executionProviders?:string[], timeoutMs?:number,
   *   runtime?:object}} [options]
   */
  function ensureSuperResolutionSession(options) {
    if (session) return Promise.resolve(session);
    if (sessionPromise) return sessionPromise;

    const opts = options || {};
    const timeoutMs = opts.timeoutMs || DEFAULT_SESSION_TIMEOUT_MS;
    const expected = (opts.expectedSha256 || SR_MODEL.sha256).toLowerCase();
    const providers = opts.executionProviders || ['wasm'];

    const load = async function () {
      const api = await ensureOrtRuntime(opts.runtime);
      state = 'loading-model';
      let bytes = opts.modelBytes;
      if (!bytes) {
        const url = opts.modelUrl || SR_MODEL.url;
        const fetchModel =
          opts.fetchModel ||
          async function (u) {
            const res = await fetch(u);
            if (!res.ok) throw new Error('Model request failed: HTTP ' + res.status + ' for ' + u);
            return res.arrayBuffer();
          };
        bytes = new Uint8Array(await fetchModel(url));
      }
      if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
        throw new Error('Model bytes are empty or not a Uint8Array.');
      }
      const actual = await sha256Hex(bytes);
      if (actual !== expected) {
        const err = new Error('Model SHA-256 mismatch: expected ' + expected + ', got ' + actual);
        err.code = 'SR_MODEL_HASH_MISMATCH';
        throw err;
      }
      const started = now();
      const created = await api.InferenceSession.create(bytes, {
        executionProviders: providers,
        graphOptimizationLevel: 'all',
      });
      const info = inspectSession(created);
      assertModelContract(info);
      info.sha256 = actual;
      info.byteLength = bytes.byteLength;
      info.executionProviders = providers.slice();
      info.sessionCreateMs = now() - started;
      return { created: created, info: info };
    };

    sessionPromise = withTimeout(load(), timeoutMs, 'Super-resolution model load')
      .then(function (result) {
        session = result.created;
        sessionInfo = result.info;
        state = 'ready';
        return session;
      })
      .catch(function (err) {
        state = 'error';
        lastError = err.message;
        sessionPromise = null;
        throw err;
      });
    return sessionPromise;
  }

  function now() {
    return root.performance && root.performance.now ? root.performance.now() : Date.now();
  }

  /**
   * Validates an NCHW float32 RGB tensor in [0, 1].
   * @returns {{height:number, width:number}}
   */
  function validateSuperResolutionInput(data, dims) {
    if (!(data instanceof Float32Array)) {
      throw new TypeError('Super-resolution input must be a Float32Array.');
    }
    if (!Array.isArray(dims) || dims.length !== 4) {
      throw new RangeError('Super-resolution input must have rank 4 [1,3,H,W].');
    }
    const n = dims[0];
    const c = dims[1];
    const h = dims[2];
    const w = dims[3];
    if (n !== 1) throw new RangeError('Batch size must be 1, got ' + n + '.');
    if (c !== SR_MODEL.channels) throw new RangeError('Expected 3 channels (RGB), got ' + c + '.');
    if (!Number.isInteger(h) || !Number.isInteger(w) || h < 1 || w < 1) {
      throw new RangeError('Height and width must be positive integers.');
    }
    if (h > MAX_INPUT_SIDE || w > MAX_INPUT_SIDE) {
      throw new RangeError(
        'Input ' + w + 'x' + h + ' exceeds ' + MAX_INPUT_SIDE + 'px per side; tiling is not implemented yet.'
      );
    }
    if (data.length !== c * h * w) {
      throw new RangeError('Data length ' + data.length + ' does not match dims (' + c * h * w + ').');
    }
    for (let i = 0; i < data.length; i += 1) {
      const v = data[i];
      if (!(v >= 0 && v <= 1)) {
        throw new RangeError('Input values must be finite and within [0, 1]; index ' + i + ' is ' + v + '.');
      }
    }
    return { height: h, width: w };
  }

  /**
   * Runs one ×4 inference. WASM inference executes on the calling thread, so the timeout
   * cannot preempt a running computation; an over-budget run is rejected and discarded.
   * @returns {Promise<{data:Float32Array, dims:number[], height:number, width:number, elapsedMs:number}>}
   */
  async function runSuperResolution(data, dims, options) {
    const opts = options || {};
    const timeoutMs = opts.timeoutMs || DEFAULT_INFERENCE_TIMEOUT_MS;
    const size = validateSuperResolutionInput(data, dims);
    if (!session || !ort) {
      throw new Error('Super-resolution session is not ready. Call ensureSuperResolutionSession() first.');
    }
    const feeds = {};
    const inputTensor = new ort.Tensor('float32', data, dims.slice());
    feeds[SR_MODEL.inputName] = inputTensor;
    let results = null;
    let keep = null;
    try {
      const started = now();
      results = await withTimeout(session.run(feeds), timeoutMs, 'Super-resolution inference');
      const elapsedMs = now() - started;
      if (elapsedMs > timeoutMs) {
        throw timeoutError('Super-resolution inference', timeoutMs);
      }
      const out = results[SR_MODEL.outputName];
      if (!out) throw invalidOutput('Model produced no "' + SR_MODEL.outputName + '" tensor.');
      const expectedDims = [1, SR_MODEL.channels, size.height * SR_MODEL.scale, size.width * SR_MODEL.scale];
      const outDims = Array.from(out.dims || []);
      if (outDims.join(',') !== expectedDims.join(',')) {
        throw invalidOutput('Unexpected output dims ' + JSON.stringify(outDims) + ', expected ' + JSON.stringify(expectedDims));
      }
      if (out.type !== 'float32') throw invalidOutput('Unexpected output type: ' + out.type);
      keep = out;
      return {
        data: out.data,
        dims: outDims,
        height: expectedDims[2],
        width: expectedDims[3],
        elapsedMs: elapsedMs,
        outputName: SR_MODEL.outputName,
        dispose: function () {
          disposeTensor(out);
        },
      };
    } finally {
      disposeTensor(inputTensor);
      if (results) {
        for (const name in results) {
          if (results[name] !== keep) disposeTensor(results[name]);
        }
      }
    }
  }

  function invalidOutput(message) {
    const err = new Error(message);
    err.code = 'SR_INVALID_OUTPUT';
    return err;
  }

  function disposeTensor(tensor) {
    if (tensor && typeof tensor.dispose === 'function') {
      try {
        tensor.dispose();
      } catch (e) {
        // already released
      }
    }
  }

  async function releaseSuperResolutionSession() {
    const s = session;
    session = null;
    sessionPromise = null;
    sessionInfo = null;
    state = 'idle';
    if (s && typeof s.release === 'function') await s.release();
  }

  function resetSuperResolutionForTests() {
    ort = null;
    runtimePromise = null;
    session = null;
    sessionPromise = null;
    sessionInfo = null;
    lastError = null;
    state = 'idle';
  }

  return {
    SR_MODEL: SR_MODEL,
    ORT_RUNTIME: ORT_RUNTIME,
    SR_MAX_INPUT_SIDE: MAX_INPUT_SIDE,
    srWithTimeout: withTimeout,
    srSha256Hex: sha256Hex,
    ensureOrtRuntime: ensureOrtRuntime,
    ensureSuperResolutionSession: ensureSuperResolutionSession,
    inspectSuperResolutionSession: inspectSession,
    validateSuperResolutionInput: validateSuperResolutionInput,
    runSuperResolution: runSuperResolution,
    getSuperResolutionState: getSuperResolutionState,
    releaseSuperResolutionSession: releaseSuperResolutionSession,
    resetSuperResolutionForTests: resetSuperResolutionForTests,
  };
});
