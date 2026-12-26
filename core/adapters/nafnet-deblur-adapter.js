/**
 * LumaTrace — NAFNet-GoPro-width32 deblur adapter (Stage 5.2D).
 * ImageFrame RGBA8 → same-size ImageFrame RGBA8 via verified local ONNX + ORT Web 1.31.1 WASM.
 * Engine registration is via core/methods/nafnet-deblur.js (method id ai-deblur-nafnet-gopro-w32).
 *
 * Contract:
 *   input  float32 NCHW [1,3,H',W'] RGB in [0,1], H'/W' multiples of 16 (zero-pad right/bottom)
 *   output float32 NCHW same padded size; crop to original H×W; quality gates on raw crop;
 *   only then clamp to [0,1] for uint8. Alpha restored exactly from the source.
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

  const NAFNET_MODEL = Object.freeze({
    id: 'nafnet-gopro-w32',
    url: '/vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx',
    sha256: '4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936',
    byteLength: 68893222,
    inputName: 'input',
    outputName: 'output',
    channels: 3,
    padderSize: 16,
  });

  const ORT_RUNTIME = Object.freeze({
    version: '1.31.1',
    moduleUrl: '/vendor/onnxruntime/ort.wasm.min.mjs',
    wasmPaths: '/vendor/onnxruntime/',
  });

  // Untiled limits: Stage 5.5E hard max 1024² (benchmarked); default soft cap remains 256²
  // when callers omit maxInputPixels. Method / Worker always pass the hard max explicitly.
  const DEFAULT_MAX_INPUT_PIXELS = 256 * 256;
  const HARD_MAX_INPUT_PIXELS = 1024 * 1024;
  const HARD_MAX_INPUT_SIDE = 1024;
  const MAIN_THREAD_MAX_INPUT_PIXELS = 64 * 64;
  const DEFAULT_RUNTIME_TIMEOUT_MS = 30000;
  const DEFAULT_SESSION_TIMEOUT_MS = 120000;
  // Large full-frame WASM (≈100 s @1024² on Ryzen 7 3700U) needs headroom.
  const DEFAULT_INFERENCE_TIMEOUT_MS = 600000;

  const U8_TO_UNIT = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) U8_TO_UNIT[i] = i / 255;

  let ort = null;
  let runtimePromise = null;
  let session = null;
  let sessionPromise = null;
  let sessionInfo = null;
  let lastError = null;
  let state = 'idle'; // idle | loading-runtime | loading-model | ready | error
  let inferenceQueue = Promise.resolve();

  function adapterError(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function loadModule(globalKey, relPath) {
    const LT = root.LumaTrace || {};
    if (typeof LT[globalKey] === 'function' || LT[globalKey]) return LT;
    if (typeof require === 'function') return require(relPath);
    throw new Error('Missing dependency "' + globalKey + '"; load ' + relPath + ' first.');
  }

  function deps() {
    return {
      frames: loadModule('createFrameFromBuffer', '../image-frame.js'),
      results: loadModule('createSuccessResult', '../result.js'),
      gates: loadModule('evaluateNafnetQualityGates', '../quality/nafnet-quality-gates.js'),
    };
  }

  function now() {
    return root.performance && root.performance.now ? root.performance.now() : Date.now();
  }

  function withTimeout(promise, ms, label) {
    if (!(ms > 0) || !Number.isFinite(ms)) {
      return Promise.reject(adapterError('Invalid timeout for ' + label + ': ' + ms, 'INVALID_TIMEOUT'));
    }
    let timer = null;
    const timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        reject(adapterError(label + ' timed out after ' + ms + 'ms.', 'NAFNET_TIMEOUT'));
      }, ms);
    });
    return Promise.race([Promise.resolve(promise), timeout]).finally(function () {
      clearTimeout(timer);
    });
  }

  function toHex(buffer) {
    const bytes = new Uint8Array(buffer);
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  async function sha256Hex(bytes) {
    const subtle = root.crypto && root.crypto.subtle;
    if (!subtle) throw adapterError('crypto.subtle is unavailable; cannot verify model integrity.', 'NAFNET_HASH_UNAVAILABLE');
    return toHex(await subtle.digest('SHA-256', bytes));
  }

  function isBrowserMainThread() {
    return typeof root.window !== 'undefined' && root.window === root && typeof root.document !== 'undefined';
  }

  function padAmount(size, padder) {
    return (padder - (size % padder)) % padder;
  }

  /** Zero-pad NCHW RGB on right and bottom (official NAFNet F.pad). */
  function padNchwZero(data, height, width, padder) {
    const padH = padAmount(height, padder);
    const padW = padAmount(width, padder);
    if (!padH && !padW) {
      return { data: data, dims: [1, 3, height, width], padH: 0, padW: 0, origH: height, origW: width };
    }
    const outH = height + padH;
    const outW = width + padW;
    const planeIn = height * width;
    const planeOut = outH * outW;
    const out = new Float32Array(3 * planeOut);
    for (let c = 0; c < 3; c += 1) {
      const srcBase = c * planeIn;
      const dstBase = c * planeOut;
      for (let y = 0; y < height; y += 1) {
        out.set(data.subarray(srcBase + y * width, srcBase + y * width + width), dstBase + y * outW);
      }
    }
    return { data: out, dims: [1, 3, outH, outW], padH: padH, padW: padW, origH: height, origW: width };
  }

  function cropNchw(data, paddedH, paddedW, origH, origW) {
    if (paddedH === origH && paddedW === origW) return data;
    const planeIn = paddedH * paddedW;
    const planeOut = origH * origW;
    const out = new Float32Array(3 * planeOut);
    for (let c = 0; c < 3; c += 1) {
      const srcBase = c * planeIn;
      const dstBase = c * planeOut;
      for (let y = 0; y < origH; y += 1) {
        out.set(data.subarray(srcBase + y * paddedW, srcBase + y * paddedW + origW), dstBase + y * origW);
      }
    }
    return out;
  }

  function rgbaToNchw(rgba, width, height) {
    const plane = width * height;
    const out = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i += 1) {
      const p = i * 4;
      out[i] = U8_TO_UNIT[rgba[p]];
      out[plane + i] = U8_TO_UNIT[rgba[p + 1]];
      out[2 * plane + i] = U8_TO_UNIT[rgba[p + 2]];
    }
    return out;
  }

  /**
   * Clamp raw NCHW to uint8 RGBA, restoring source alpha exactly.
   * Call only AFTER quality gates accept.
   */
  function nchwToRgbaClamped(nchw, width, height, sourceRgba) {
    const plane = width * height;
    const rgba = new Uint8ClampedArray(plane * 4);
    for (let i = 0; i < plane; i += 1) {
      const p = i * 4;
      let r = nchw[i];
      let g = nchw[plane + i];
      let b = nchw[2 * plane + i];
      if (!Number.isFinite(r)) r = 0;
      if (!Number.isFinite(g)) g = 0;
      if (!Number.isFinite(b)) b = 0;
      if (r < 0) r = 0;
      else if (r > 1) r = 1;
      if (g < 0) g = 0;
      else if (g > 1) g = 1;
      if (b < 0) b = 0;
      else if (b > 1) b = 1;
      rgba[p] = Math.round(r * 255);
      rgba[p + 1] = Math.round(g * 255);
      rgba[p + 2] = Math.round(b * 255);
      rgba[p + 3] = sourceRgba[p + 3];
    }
    return rgba;
  }

  function readSourcePixels(frame, frames) {
    if (!frame || typeof frame !== 'object') throw adapterError('An ImageFrame is required.', 'INVALID_INPUT');
    const width = frame.width;
    const height = frame.height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw adapterError('ImageFrame width and height must be positive integers.', 'INVALID_INPUT');
    }
    if (frame.kind !== 'buffer' && frame.kind !== 'canvas') {
      throw adapterError('Unknown ImageFrame kind: ' + frame.kind, 'INVALID_INPUT');
    }
    const pixels = frames.getFramePixels(frame);
    if (!pixels.data || pixels.data.length !== width * height * 4) {
      throw adapterError(
        'RGBA buffer length ' + (pixels.data ? pixels.data.length : 0) + ' does not match ' + width + 'x' + height + 'x4.',
        'INVALID_INPUT'
      );
    }
    return { width: width, height: height, data: pixels.data };
  }

  function enforceLimits(width, height, opts) {
    if (width > HARD_MAX_INPUT_SIDE || height > HARD_MAX_INPUT_SIDE) {
      throw adapterError(
        'Input ' +
          width +
          'x' +
          height +
          ' exceeds the ' +
          HARD_MAX_INPUT_SIDE +
          ' px side limit for untiled NAFNet inference.',
        'INPUT_TOO_LARGE'
      );
    }
    const requested = opts.maxInputPixels || DEFAULT_MAX_INPUT_PIXELS;
    const maxPixels = Math.min(requested, HARD_MAX_INPUT_PIXELS);
    if (width * height > maxPixels) {
      throw adapterError(
        'Input ' + width + 'x' + height + ' exceeds the ' + maxPixels + ' pixel limit for untiled NAFNet inference.',
        'INPUT_TOO_LARGE'
      );
    }
    const onMainThread = opts.assumeMainThread === true || (opts.assumeMainThread !== false && isBrowserMainThread());
    if (onMainThread && width * height > MAIN_THREAD_MAX_INPUT_PIXELS) {
      throw adapterError(
        'Input ' + width + 'x' + height + ' is too large for the browser main thread (max ' +
          MAIN_THREAD_MAX_INPUT_PIXELS + ' pixels); run it in a Web Worker.',
        'MAIN_THREAD_LIMIT'
      );
    }
  }

  function estimateNafnetMemory(width, height) {
    const padH = padAmount(height, NAFNET_MODEL.padderSize);
    const padW = padAmount(width, NAFNET_MODEL.padderSize);
    const pw = width + padW;
    const ph = height + padH;
    const px = pw * ph;
    // Rough: input+output f32 RGB + activations order-of-magnitude for width32 U-Net
    return {
      paddedWidth: pw,
      paddedHeight: ph,
      inputTensorBytes: 12 * px,
      outputTensorBytes: 12 * px,
      activationBytes: 256 * px,
      totalBytes: 280 * px,
    };
  }

  function getNafnetDeblurState() {
    return {
      state: state,
      ready: state === 'ready',
      error: lastError,
      runtimeLoaded: !!ort,
      sessionInfo: sessionInfo,
    };
  }

  function ensureNafnetOrtRuntime(options) {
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
          throw adapterError('ONNX Runtime module does not expose InferenceSession/Tensor/env.', 'NAFNET_RUNTIME');
        }
        api.env.wasm.wasmPaths = opts.wasmPaths || ORT_RUNTIME.wasmPaths;
        api.env.wasm.numThreads = opts.numThreads || 1;
        api.env.wasm.proxy = false;
        const ver = api.env.versions && api.env.versions.web;
        if (ver && ver !== ORT_RUNTIME.version) {
          throw adapterError('Expected ORT Web ' + ORT_RUNTIME.version + ', got ' + ver, 'NAFNET_RUNTIME');
        }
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

  function ensureNafnetSession(options) {
    if (session) return Promise.resolve(session);
    if (sessionPromise) return sessionPromise;
    const opts = options || {};
    const timeoutMs = opts.timeoutMs || DEFAULT_SESSION_TIMEOUT_MS;
    const expected = (opts.expectedSha256 || NAFNET_MODEL.sha256).toLowerCase();
    const providers = opts.executionProviders || ['wasm'];

    const load = async function () {
      const api = await ensureNafnetOrtRuntime(opts.runtime);
      state = 'loading-model';
      let bytes = opts.modelBytes;
      if (!bytes) {
        const url = opts.modelUrl || NAFNET_MODEL.url;
        const fetchModel =
          opts.fetchModel ||
          async function (u) {
            const res = await fetch(u);
            if (!res.ok) throw adapterError('Model request failed: HTTP ' + res.status + ' for ' + u, 'NAFNET_MODEL_FETCH');
            return res.arrayBuffer();
          };
        bytes = new Uint8Array(await fetchModel(url));
      }
      if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
        throw adapterError('Model bytes are empty or not a Uint8Array.', 'NAFNET_MODEL');
      }
      if (bytes.byteLength !== NAFNET_MODEL.byteLength && !opts.allowByteLengthMismatch) {
        throw adapterError(
          'Model byteLength ' + bytes.byteLength + ' != expected ' + NAFNET_MODEL.byteLength,
          'NAFNET_MODEL_SIZE'
        );
      }
      const actual = await sha256Hex(bytes);
      if (actual !== expected) {
        throw adapterError('Model SHA-256 mismatch: expected ' + expected + ', got ' + actual, 'NAFNET_MODEL_HASH_MISMATCH');
      }
      const started = now();
      const created = await api.InferenceSession.create(bytes, {
        executionProviders: providers,
        graphOptimizationLevel: 'all',
      });
      if (created.inputNames[0] !== NAFNET_MODEL.inputName || created.outputNames[0] !== NAFNET_MODEL.outputName) {
        throw adapterError(
          'Unexpected I/O names: ' + JSON.stringify(created.inputNames) + ' / ' + JSON.stringify(created.outputNames),
          'NAFNET_MODEL_CONTRACT'
        );
      }
      sessionInfo = {
        inputNames: created.inputNames.slice(),
        outputNames: created.outputNames.slice(),
        sha256: actual,
        byteLength: bytes.byteLength,
        executionProviders: providers.slice(),
        sessionCreateMs: now() - started,
        modelId: NAFNET_MODEL.id,
      };
      return created;
    };

    sessionPromise = withTimeout(load(), timeoutMs, 'NAFNet model load')
      .then(function (created) {
        session = created;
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

  async function releaseNafnetSession() {
    session = null;
    sessionPromise = null;
    sessionInfo = null;
    state = ort ? 'idle' : 'idle';
    lastError = null;
    inferenceQueue = Promise.resolve();
  }

  /**
   * Core deblur: returns ProcessingResult. Never mutates the source frame.
   */
  async function deblurImageFrame(frame, options) {
    const opts = options || {};
    const { frames, results, gates } = deps();
    const steps = [];
    const tAll0 = now();

    try {
      const source = readSourcePixels(frame, frames);
      // Immutable copy of source RGBA for alpha restore + mutation checks
      const rgbaCopy = new Uint8ClampedArray(source.data);
      enforceLimits(source.width, source.height, opts);

      await ensureNafnetSession(opts.session || {});
      if (!session || !ort) throw adapterError('NAFNet session is not ready.', 'NAFNET_NOT_READY');

      const tPre0 = now();
      const inputNchw = rgbaToNchw(rgbaCopy, source.width, source.height);
      const prepared = padNchwZero(inputNchw, source.height, source.width, NAFNET_MODEL.padderSize);
      const preprocessMs = now() - tPre0;

      steps.push({
        stage: 'preprocess',
        ms: preprocessMs,
        padH: prepared.padH,
        padW: prepared.padW,
        padded: prepared.dims.slice(),
      });

      let feeds = null;
      let rawPadded = null;
      let rawCropped = null;
      const tInf0 = now();
      try {
        feeds = {
          [NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
        };
        const timeoutMs = opts.timeoutMs || DEFAULT_INFERENCE_TIMEOUT_MS;
        const outMap = await withTimeout(session.run(feeds), timeoutMs, 'NAFNet inference');
        const outTensor = outMap[NAFNET_MODEL.outputName];
        if (!outTensor || !outTensor.data) throw adapterError('Missing model output tensor.', 'NAFNET_INVALID_OUTPUT');
        rawPadded = outTensor.data instanceof Float32Array ? outTensor.data : new Float32Array(outTensor.data);
        if (outTensor.dims.join(',') !== prepared.dims.join(',')) {
          throw adapterError(
            'Output dims ' + outTensor.dims + ' != padded input ' + prepared.dims,
            'NAFNET_INVALID_OUTPUT'
          );
        }
        rawCropped = cropNchw(rawPadded, prepared.dims[2], prepared.dims[3], prepared.origH, prepared.origW);
      } finally {
        feeds = null;
      }
      const inferenceMs = now() - tInf0;

      const tPost0 = now();
      const gateEval = gates.evaluateNafnetQualityGates(rawCropped, {
        height: source.height,
        width: source.width,
        inputNchw: inputNchw,
      });
      steps.push({ stage: 'quality_gates', decision: gateEval.decision, gates: gateEval.gates });

      if (!gateEval.accepted) {
        const postprocessMs = now() - tPost0;
        return results.createErrorResult(
          {
            code: 'NAFNET_QUALITY_REJECTED',
            message: 'NAFNet output rejected by quality gates: ' + gateEval.decision + ' — ' +
              (gateEval.gates.find(function (g) {
                return g.gate === 'D_result_acceptance';
              }) || {}).reason,
          },
          steps,
          {
            methodId: 'ai-deblur-nafnet-gopro-w32',
            modelId: NAFNET_MODEL.id,
            modelSha256: sessionInfo && sessionInfo.sha256,
            originalSize: [source.width, source.height],
            outputSize: null,
            durationMs: now() - tAll0,
            preprocessMs: preprocessMs,
            inferenceMs: inferenceMs,
            postprocessMs: postprocessMs,
            executionProviders: (sessionInfo && sessionInfo.executionProviders) || ['wasm'],
            padding: { padH: prepared.padH, padW: prepared.padW },
            qualityGates: gateEval,
            clipping: {
              clipPct: gateEval.analysis.clipPct,
              min: gateEval.analysis.min,
              max: gateEval.analysis.max,
              maxAbs: gateEval.analysis.maxAbs,
              below0: gateEval.analysis.below0,
              above1: gateEval.analysis.above1,
            },
          }
        );
      }

      const outRgba = nchwToRgbaClamped(rawCropped, source.width, source.height, rgbaCopy);
      const outFrame = frames.createFrameFromBuffer(source.width, source.height, outRgba);
      const postprocessMs = now() - tPost0;
      rawPadded = null;
      rawCropped = null;

      return results.createSuccessResult(
        outFrame,
        steps.concat([{ stage: 'postprocess', ms: postprocessMs }]),
        {
          methodId: 'ai-deblur-nafnet-gopro-w32',
          modelId: NAFNET_MODEL.id,
          modelSha256: sessionInfo && sessionInfo.sha256,
          originalSize: [source.width, source.height],
          outputSize: [source.width, source.height],
          durationMs: now() - tAll0,
          preprocessMs: preprocessMs,
          inferenceMs: inferenceMs,
          postprocessMs: postprocessMs,
          executionProviders: (sessionInfo && sessionInfo.executionProviders) || ['wasm'],
          padding: { padH: prepared.padH, padW: prepared.padW },
          qualityGates: gateEval,
          clipping: {
            clipPct: gateEval.analysis.clipPct,
            min: gateEval.analysis.min,
            max: gateEval.analysis.max,
            maxAbs: gateEval.analysis.maxAbs,
            below0: gateEval.analysis.below0,
            above1: gateEval.analysis.above1,
          },
          qualityNote: 'Quality gates are numerical safety checks only; they do not guarantee visual improvement.',
        }
      );
    } catch (err) {
      return results.createErrorResult(
        {
          code: (err && err.code) || 'NAFNET_FAILED',
          message: err && err.message ? err.message : String(err),
        },
        steps,
        {
          methodId: 'ai-deblur-nafnet-gopro-w32',
          modelId: NAFNET_MODEL.id,
          durationMs: now() - tAll0,
        }
      );
    }
  }

  function deblurImageFrameQueued(frame, options) {
    const run = inferenceQueue.then(function () {
      return deblurImageFrame(frame, options);
    });
    inferenceQueue = run.then(
      function () {},
      function () {}
    );
    return run;
  }

  // Expose helpers for tests
  return {
    NAFNET_MODEL: NAFNET_MODEL,
    NAFNET_DEFAULT_MAX_INPUT_PIXELS: DEFAULT_MAX_INPUT_PIXELS,
    NAFNET_HARD_MAX_INPUT_PIXELS: HARD_MAX_INPUT_PIXELS,
    NAFNET_HARD_MAX_INPUT_SIDE: HARD_MAX_INPUT_SIDE,
    NAFNET_MAIN_THREAD_MAX_INPUT_PIXELS: MAIN_THREAD_MAX_INPUT_PIXELS,
    ensureNafnetOrtRuntime: ensureNafnetOrtRuntime,
    ensureNafnetSession: ensureNafnetSession,
    releaseNafnetSession: releaseNafnetSession,
    getNafnetDeblurState: getNafnetDeblurState,
    deblurImageFrame: deblurImageFrameQueued,
    deblurImageFrameDirect: deblurImageFrame,
    padNchwZero: padNchwZero,
    cropNchw: cropNchw,
    rgbaToNchw: rgbaToNchw,
    nchwToRgbaClamped: nchwToRgbaClamped,
    estimateNafnetMemory: estimateNafnetMemory,
  };
});
