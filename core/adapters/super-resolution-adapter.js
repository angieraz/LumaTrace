/**
 * LumaTrace — Real-ESRGAN general-x4v3 adapter: ImageFrame (RGBA8) → ×4 ImageFrame (RGBA8).
 * Stage 4.2B: not registered in the engine and not connected to the UI.
 *
 * Tensor contract (verified against upstream RealESRGANer.enhance and the vendored export):
 *   input  float32 NCHW [1,3,H,W], RGB order, value = u8 / 255, no mean/std normalization
 *   output float32 NCHW [1,3,4H,4W], RGB order, clamp to [0,1], u8 = round(v * 255)
 *   grayscale sources are returned as gray (0.299 R + 0.587 G + 0.114 B), as upstream does
 *   alpha is upscaled separately with bilinear (half-pixel centers, cv2.INTER_LINEAR semantics)
 *
 * WASM inference is synchronous on the calling thread and cannot be interrupted by timers.
 * Intended to run inside a Web Worker; on a browser main thread only tiny inputs are accepted.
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
  const DEFAULT_MAX_INPUT_PIXELS = 256 * 256;
  const HARD_MAX_INPUT_PIXELS = 512 * 512;
  const MAIN_THREAD_MAX_INPUT_PIXELS = 64 * 64;
  const DEFAULT_INFERENCE_TIMEOUT_MS = 120000;

  const U8_TO_UNIT = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) U8_TO_UNIT[i] = i / 255;

  let inferenceQueue = Promise.resolve();

  function adapterError(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function loadModule(globalKey, relPath) {
    const LT = root.LumaTrace || {};
    if (typeof LT[globalKey] === 'function') return LT;
    if (typeof require === 'function') return require(relPath);
    throw new Error('Missing dependency "' + globalKey + '"; load ' + relPath + ' first.');
  }

  function deps() {
    return {
      ort: loadModule('runSuperResolution', './onnx-runtime-adapter.js'),
      frames: loadModule('createFrameFromBuffer', '../image-frame.js'),
      results: loadModule('createSuccessResult', '../result.js'),
    };
  }

  function now() {
    return root.performance && root.performance.now ? root.performance.now() : Date.now();
  }

  function isBrowserMainThread() {
    return typeof root.window !== 'undefined' && root.window === root && typeof root.document !== 'undefined';
  }

  /**
   * Rough working-set estimate for one untiled inference, in bytes.
   * input f32 (12/px) + output f32 (192/px) + output RGBA (64/px)
   * + two 64-channel f32 activations (512/px) + 48-channel pre-shuffle f32 (192/px).
   */
  function estimateSuperResolutionMemory(width, height) {
    const px = width * height;
    return {
      inputTensorBytes: 12 * px,
      outputTensorBytes: 192 * px,
      outputRgbaBytes: 64 * px,
      activationBytes: 704 * px,
      totalBytes: 972 * px,
    };
  }

  /**
   * @returns {{width:number,height:number,data:Uint8ClampedArray|Uint8Array}}
   */
  function readSourcePixels(frame, frames) {
    if (!frame || typeof frame !== 'object') {
      throw adapterError('An ImageFrame is required.', 'INVALID_INPUT');
    }
    const width = frame.width;
    const height = frame.height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw adapterError('ImageFrame width and height must be positive integers.', 'INVALID_INPUT');
    }
    if (frame.kind !== 'buffer' && frame.kind !== 'canvas') {
      throw adapterError('Unknown ImageFrame kind: ' + frame.kind, 'INVALID_INPUT');
    }
    if (frame.kind === 'buffer' && !(frame.data instanceof Uint8ClampedArray || frame.data instanceof Uint8Array)) {
      throw adapterError('Buffer ImageFrame data must be a Uint8ClampedArray or Uint8Array.', 'INVALID_INPUT');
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

  function enforceLimits(width, height, opts, ortApi) {
    const maxSide = ortApi.SR_MAX_INPUT_SIDE;
    if (width > maxSide || height > maxSide) {
      throw adapterError(
        'Input ' + width + 'x' + height + ' exceeds ' + maxSide + 'px per side; tiling is not implemented yet.',
        'INPUT_TOO_LARGE'
      );
    }
    const requested = opts.maxInputPixels || DEFAULT_MAX_INPUT_PIXELS;
    const maxPixels = Math.min(requested, HARD_MAX_INPUT_PIXELS);
    if (width * height > maxPixels) {
      throw adapterError(
        'Input ' + width + 'x' + height + ' exceeds the ' + maxPixels + ' pixel limit for untiled inference.',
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

  /**
   * RGBA8 → float32 NCHW RGB in [0,1].
   * @returns {{data:Float32Array, grayscale:boolean, opaque:boolean}}
   */
  function rgbaToRgbTensor(rgba, width, height) {
    const flags = scanRgba(rgba);
    return {
      data: rgbaRegionToRgbTensor(rgba, width, 0, 0, width, height),
      grayscale: flags.grayscale,
      opaque: flags.opaque,
    };
  }

  /**
   * Whole-image flags: grayscale (every pixel R=G=B) and opaque (every alpha 255).
   */
  function scanRgba(rgba) {
    let grayscale = true;
    let opaque = true;
    for (let p = 0; p < rgba.length; p += 4) {
      if (grayscale && (rgba[p] !== rgba[p + 1] || rgba[p + 1] !== rgba[p + 2])) grayscale = false;
      if (opaque && rgba[p + 3] !== 255) opaque = false;
      if (!grayscale && !opaque) break;
    }
    return { grayscale: grayscale, opaque: opaque };
  }

  /**
   * RGBA8 region (x0,y0,w,h) of an image `imageWidth` wide → float32 NCHW RGB in [0,1].
   */
  function rgbaRegionToRgbTensor(rgba, imageWidth, x0, y0, w, h) {
    const plane = w * h;
    const out = new Float32Array(3 * plane);
    const g0 = plane;
    const b0 = 2 * plane;
    let i = 0;
    for (let y = 0; y < h; y += 1) {
      let p = ((y0 + y) * imageWidth + x0) * 4;
      for (let x = 0; x < w; x += 1, i += 1, p += 4) {
        out[i] = U8_TO_UNIT[rgba[p]];
        out[g0 + i] = U8_TO_UNIT[rgba[p + 1]];
        out[b0 + i] = U8_TO_UNIT[rgba[p + 2]];
      }
    }
    return out;
  }

  /**
   * float32 NCHW RGB → RGBA8 (alpha 255). Values are clamped to [0,1] before rounding;
   * non-finite values become 0.
   */
  function rgbTensorToRgba(tensor, width, height, options) {
    const plane = width * height;
    if (!(tensor instanceof Float32Array) || tensor.length !== 3 * plane) {
      throw adapterError('Output tensor must be a Float32Array of length ' + 3 * plane + '.', 'SR_INVALID_OUTPUT');
    }
    const rgba = (options && options.target) || new Uint8ClampedArray(4 * plane);
    const clamped = { below: 0, above: 0, nonFinite: 0 };
    writeRgbTensorRegion(tensor, width, height, { x: 0, y: 0, w: width, h: height }, rgba, width, 0, 0, !!(options && options.grayscale), clamped);
    return { data: rgba, clamped: clamped };
  }

  /**
   * Writes crop (x,y,w,h) of a float32 NCHW RGB tensor (tensorWidth × tensorHeight) into an RGBA8
   * target `targetWidth` wide at (dx,dy), alpha 255. Clamps to [0,1] then rounds v×255;
   * non-finite values become 0. Counts are accumulated into `clamped`.
   */
  function writeRgbTensorRegion(tensor, tensorWidth, tensorHeight, crop, target, targetWidth, dx, dy, grayscale, clamped) {
    const plane = tensorWidth * tensorHeight;
    const g0 = plane;
    const b0 = 2 * plane;
    let below = 0;
    let above = 0;
    let nonFinite = 0;
    for (let y = 0; y < crop.h; y += 1) {
      let i = (crop.y + y) * tensorWidth + crop.x;
      let p = ((dy + y) * targetWidth + dx) * 4;
      for (let x = 0; x < crop.w; x += 1, i += 1, p += 4) {
        let r = tensor[i];
        let g = tensor[g0 + i];
        let b = tensor[b0 + i];
        if (!(r >= 0 && r <= 1)) {
          if (r > 1) { above += 1; r = 1; } else { if (r !== r) nonFinite += 1; else below += 1; r = 0; }
        }
        if (!(g >= 0 && g <= 1)) {
          if (g > 1) { above += 1; g = 1; } else { if (g !== g) nonFinite += 1; else below += 1; g = 0; }
        }
        if (!(b >= 0 && b <= 1)) {
          if (b > 1) { above += 1; b = 1; } else { if (b !== b) nonFinite += 1; else below += 1; b = 0; }
        }
        if (grayscale) {
          const v = Math.round((0.299 * r + 0.587 * g + 0.114 * b) * 255);
          target[p] = v;
          target[p + 1] = v;
          target[p + 2] = v;
        } else {
          target[p] = Math.round(r * 255);
          target[p + 1] = Math.round(g * 255);
          target[p + 2] = Math.round(b * 255);
        }
        target[p + 3] = 255;
      }
    }
    clamped.below += below;
    clamped.above += above;
    clamped.nonFinite += nonFinite;
  }

  /**
   * Bilinear (half-pixel centers) upscale of the source alpha channel into dst[4j+3].
   */
  function upscaleAlphaInto(src, width, height, dst, scale) {
    const outW = width * scale;
    const outH = height * scale;
    const x0s = new Int32Array(outW);
    const x1s = new Int32Array(outW);
    const fxs = new Float32Array(outW);
    for (let x = 0; x < outW; x += 1) {
      const s = axisSample((x + 0.5) / scale - 0.5, width);
      x0s[x] = s.i0;
      x1s[x] = s.i1;
      fxs[x] = s.f;
    }
    for (let y = 0; y < outH; y += 1) {
      const sy = axisSample((y + 0.5) / scale - 0.5, height);
      const row0 = sy.i0 * width;
      const row1 = sy.i1 * width;
      const fy = sy.f;
      let p = y * outW * 4 + 3;
      for (let x = 0; x < outW; x += 1, p += 4) {
        const fx = fxs[x];
        const a00 = src[(row0 + x0s[x]) * 4 + 3];
        const a01 = src[(row0 + x1s[x]) * 4 + 3];
        const a10 = src[(row1 + x0s[x]) * 4 + 3];
        const a11 = src[(row1 + x1s[x]) * 4 + 3];
        const top = a00 + (a01 - a00) * fx;
        const bottom = a10 + (a11 - a10) * fx;
        dst[p] = Math.round(top + (bottom - top) * fy);
      }
    }
  }

  function axisSample(s, size) {
    if (s <= 0) return { i0: 0, i1: 0, f: 0 };
    const i0 = Math.floor(s);
    if (i0 >= size - 1) return { i0: size - 1, i1: size - 1, f: 0 };
    return { i0: i0, i1: i0 + 1, f: s - i0 };
  }

  function stageCode(stage) {
    switch (stage) {
      case 'validate':
        return 'INVALID_INPUT';
      case 'initialize':
        return 'SR_INIT_FAILED';
      case 'inference':
        return 'SR_INFERENCE_FAILED';
      case 'postprocess':
        return 'SR_INVALID_OUTPUT';
      default:
        return 'SR_FAILED';
    }
  }

  function serialize(task) {
    const run = inferenceQueue.then(task, task);
    inferenceQueue = run.then(
      function () {},
      function () {}
    );
    return run;
  }

  /**
   * Upscale an RGBA ImageFrame ×4 with Real-ESRGAN general-x4v3. Never rejects for processing
   * errors: resolves with a ProcessingResult (ok=false and errors[] on failure).
   * Runtime and model are initialized lazily on first use and reused afterwards.
   *
   * @param {object} frame ImageFrame (buffer or canvas)
   * @param {{session?:object, timeoutMs?:number, maxInputPixels?:number,
   *   assumeMainThread?:boolean}} [options]
   *   session: forwarded to ensureSuperResolutionSession on first initialization
   *   (runtime/module URLs, model bytes/URL, execution providers, timeout).
   * @returns {Promise<object>} ProcessingResult
   */
  function upscaleImageFrameX4(frame, options) {
    return serialize(function () {
      return runUpscale(frame, options || {});
    });
  }

  async function runUpscale(frame, opts) {
    const d = deps();
    const started = now();
    const timings = { initializeMs: 0, preprocessMs: 0, inferenceMs: 0, postprocessMs: 0 };
    const step = { index: 0, methodId: METHOD_ID, ok: false, params: { scale: SCALE }, error: null };
    const meta = {
      adapter: 'super-resolution',
      methodId: METHOD_ID,
      modelId: d.ort.SR_MODEL.id,
      scale: SCALE,
      original: frame && frame.width ? { width: frame.width, height: frame.height } : null,
      output: null,
      timings: timings,
    };
    let stage = 'validate';
    let inference = null;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const enter = function (next) {
      stage = next;
      if (!onProgress) return;
      try {
        onProgress({ stage: next });
      } catch (e) {
        // progress listeners must not affect processing
      }
    };
    try {
      const src = readSourcePixels(frame, d.frames);
      enforceLimits(src.width, src.height, opts, d.ort);
      meta.memoryEstimate = estimateSuperResolutionMemory(src.width, src.height);

      enter('initialize');
      let t = now();
      await d.ort.ensureSuperResolutionSession(opts.session);
      timings.initializeMs = now() - t;
      const info = d.ort.getSuperResolutionState().sessionInfo;
      meta.executionProvider = info && info.executionProviders ? info.executionProviders[0] : null;
      meta.modelSha256 = info ? info.sha256 : null;

      enter('preprocess');
      t = now();
      let input = rgbaToRgbTensor(src.data, src.width, src.height);
      meta.grayscale = input.grayscale;
      meta.alpha = input.opaque ? 'opaque' : 'bilinear';
      timings.preprocessMs = now() - t;

      enter('inference');
      const dims = [1, 3, src.height, src.width];
      let tensorData = input.data;
      input = { grayscale: input.grayscale, opaque: input.opaque };
      inference = await d.ort.runSuperResolution(tensorData, dims, {
        timeoutMs: opts.timeoutMs || DEFAULT_INFERENCE_TIMEOUT_MS,
      });
      tensorData = null;
      timings.inferenceMs = inference.elapsedMs;

      enter('postprocess');
      t = now();
      const outW = src.width * SCALE;
      const outH = src.height * SCALE;
      if (inference.width !== outW || inference.height !== outH) {
        throw adapterError(
          'Model output ' + inference.width + 'x' + inference.height + ' is not exactly ' + outW + 'x' + outH + '.',
          'SR_INVALID_OUTPUT'
        );
      }
      const converted = rgbTensorToRgba(inference.data, outW, outH, { grayscale: input.grayscale });
      if (inference.dispose) inference.dispose();
      inference = null;
      if (!input.opaque) upscaleAlphaInto(src.data, src.width, src.height, converted.data, SCALE);
      const outFrame = d.frames.createFrameFromBuffer(outW, outH, converted.data);
      if (outFrame.width !== src.width * SCALE || outFrame.height !== src.height * SCALE) {
        throw adapterError('Output frame dimensions are not exactly ×4.', 'SR_INVALID_OUTPUT');
      }
      timings.postprocessMs = now() - t;

      meta.output = { width: outW, height: outH };
      meta.clamped = converted.clamped;
      meta.durationMs = now() - started;
      step.ok = true;
      return d.results.createSuccessResult(outFrame, [step], meta);
    } catch (err) {
      step.error = err && err.message ? err.message : String(err);
      meta.failedStage = stage;
      meta.durationMs = now() - started;
      return d.results.createErrorResult(
        { message: step.error, code: (err && err.code) || stageCode(stage), methodId: METHOD_ID },
        [step],
        meta
      );
    } finally {
      if (inference && inference.dispose) inference.dispose();
    }
  }

  return {
    SR_METHOD_ID: METHOD_ID,
    SR_SCALE: SCALE,
    SR_DEFAULT_MAX_INPUT_PIXELS: DEFAULT_MAX_INPUT_PIXELS,
    SR_HARD_MAX_INPUT_PIXELS: HARD_MAX_INPUT_PIXELS,
    SR_MAIN_THREAD_MAX_INPUT_PIXELS: MAIN_THREAD_MAX_INPUT_PIXELS,
    upscaleImageFrameX4: upscaleImageFrameX4,
    estimateSuperResolutionMemory: estimateSuperResolutionMemory,
    srRgbaToRgbTensor: rgbaToRgbTensor,
    srRgbTensorToRgba: rgbTensorToRgba,
    srUpscaleAlphaInto: upscaleAlphaInto,
    srScanRgba: scanRgba,
    srRgbaRegionToRgbTensor: rgbaRegionToRgbTensor,
    srWriteRgbTensorRegion: writeRgbTensorRegion,
    srReadSourcePixels: readSourcePixels,
    srRunExclusive: serialize,
    srStageCode: stageCode,
  };
});
