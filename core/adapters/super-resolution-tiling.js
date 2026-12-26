/**
 * LumaTrace — tiled Real-ESRGAN general-x4v3 inference (Stage 4.2D).
 * Not registered in the engine and not connected to the UI; used by the SR worker host.
 *
 * Tiling convention
 *   tileSize — edge of the *core* tile in input pixels. Cores partition the image exactly
 *              (no overlap, no gaps); edge cores may be smaller.
 *   overlap  — halo (padding) added on EACH side of a core, clamped at image borders.
 *              Neighbouring inference regions therefore share 2 × overlap input pixels.
 *   Each core is inferred together with its halo; only the core ×4 is written to the output.
 *   An image no larger than one tile is a single tile with no halo (identical to untiled).
 *
 * Pre/postprocessing, alpha handling and the ONNX session are the verified ones from
 * super-resolution-adapter.js / onnx-runtime-adapter.js; nothing is re-implemented here.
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

  const SCALE = 4;
  const DEFAULT_TILE_SIZE = 256;
  // Smallest halo meeting the seam target (max |Δ| ≤ 1, seam-band MAE ≤ 0.05) in
  // docs/research/SR_TILING_EXPERIMENTS.md. 48 px measured byte-identical at +11% compute.
  const DEFAULT_OVERLAP = 32;
  const MIN_TILE_SIZE = 32;
  const MAX_TILE_SIZE = 256;
  const MAX_OVERLAP = 96;
  // Output RGBA budget of 64 MiB (input ≤ 1 MP → output ≤ 16 MP) bounds the largest buffers.
  const MAX_INPUT_PIXELS = 1024 * 1024;
  const MAX_INPUT_SIDE = 2048;
  const DEFAULT_MAX_ESTIMATED_BYTES = 384 * 1024 * 1024;
  const DEFAULT_TILE_TIMEOUT_MS = 120000;

  function tilingError(message, code) {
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
      sr: loadModule('srWriteRgbTensorRegion', './super-resolution-adapter.js'),
      frames: loadModule('createFrameFromBuffer', '../image-frame.js'),
      results: loadModule('createSuccessResult', '../result.js'),
    };
  }

  function now() {
    return root.performance && root.performance.now ? root.performance.now() : Date.now();
  }

  function yieldToEventLoop() {
    return new Promise(function (resolve) {
      setTimeout(resolve, 0);
    });
  }

  function validateTilingOptions(tileSize, overlap) {
    if (!Number.isInteger(tileSize) || tileSize < MIN_TILE_SIZE || tileSize > MAX_TILE_SIZE) {
      throw tilingError('tileSize must be an integer in [' + MIN_TILE_SIZE + ', ' + MAX_TILE_SIZE + '].', 'INVALID_INPUT');
    }
    if (!Number.isInteger(overlap) || overlap < 0 || overlap > MAX_OVERLAP) {
      throw tilingError('overlap must be an integer in [0, ' + MAX_OVERLAP + '].', 'INVALID_INPUT');
    }
  }

  /**
   * Deterministic row-major tile plan.
   * @returns {{tileSize:number, overlap:number, cols:number, rows:number, tiles:object[],
   *   inferencePixels:number, maxTileWidth:number, maxTileHeight:number, maxTilePixels:number}}
   */
  function planTiles(width, height, tileSize, overlap) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw tilingError('Image width and height must be positive integers.', 'INVALID_INPUT');
    }
    validateTilingOptions(tileSize, overlap);
    const cols = Math.ceil(width / tileSize);
    const rows = Math.ceil(height / tileSize);
    const tiles = [];
    let inferencePixels = 0;
    let maxTileWidth = 0;
    let maxTileHeight = 0;
    let maxTilePixels = 0;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const cx = c * tileSize;
        const cy = r * tileSize;
        const cw = Math.min(tileSize, width - cx);
        const ch = Math.min(tileSize, height - cy);
        const ix = Math.max(0, cx - overlap);
        const iy = Math.max(0, cy - overlap);
        const iw = Math.min(width, cx + cw + overlap) - ix;
        const ih = Math.min(height, cy + ch + overlap) - iy;
        tiles.push({
          index: tiles.length,
          row: r,
          col: c,
          core: { x: cx, y: cy, w: cw, h: ch },
          input: { x: ix, y: iy, w: iw, h: ih },
          crop: { x: cx - ix, y: cy - iy, w: cw, h: ch },
        });
        inferencePixels += iw * ih;
        maxTileWidth = Math.max(maxTileWidth, iw);
        maxTileHeight = Math.max(maxTileHeight, ih);
        maxTilePixels = Math.max(maxTilePixels, iw * ih);
      }
    }
    return {
      tileSize: tileSize,
      overlap: overlap,
      cols: cols,
      rows: rows,
      tiles: tiles,
      inferencePixels: inferencePixels,
      maxTileWidth: maxTileWidth,
      maxTileHeight: maxTileHeight,
      maxTilePixels: maxTilePixels,
    };
  }

  /**
   * Counts how often each output pixel is written by the plan's crops (×4).
   * @returns {{outputPixels:number, missing:number, duplicated:number}}
   */
  function computeTileCoverage(plan, width, height) {
    const outW = width * SCALE;
    const outH = height * SCALE;
    const counts = new Uint8Array(outW * outH);
    for (const t of plan.tiles) {
      const x0 = t.core.x * SCALE;
      const y0 = t.core.y * SCALE;
      for (let y = 0; y < t.crop.h * SCALE; y += 1) {
        let p = (y0 + y) * outW + x0;
        for (let x = 0; x < t.crop.w * SCALE; x += 1, p += 1) counts[p] = Math.min(255, counts[p] + 1);
      }
    }
    let missing = 0;
    let duplicated = 0;
    for (let i = 0; i < counts.length; i += 1) {
      if (counts[i] === 0) missing += 1;
      else if (counts[i] > 1) duplicated += 1;
    }
    return { outputPixels: counts.length, missing: missing, duplicated: duplicated };
  }

  /**
   * Working-set estimate in bytes. Per-tile terms use the largest inference region (E pixels):
   * input f32 12/px, output f32 192/px, ~704/px activations (two 64-ch maps + 48-ch pre-shuffle).
   */
  function estimateTiledMemory(width, height, plan) {
    const px = width * height;
    const e = plan.maxTilePixels;
    const sourceRgbaBytes = 4 * px;
    const outputRgbaBytes = 64 * px;
    const tileBytes = 908 * e;
    return {
      sourceRgbaBytes: sourceRgbaBytes,
      outputRgbaBytes: outputRgbaBytes,
      tileInputTensorBytes: 12 * e,
      tileOutputTensorBytes: 192 * e,
      tileActivationBytes: 704 * e,
      totalBytes: sourceRgbaBytes + outputRgbaBytes + tileBytes,
    };
  }

  function enforceTiledLimits(width, height, opts, memory) {
    if (width > MAX_INPUT_SIDE || height > MAX_INPUT_SIDE) {
      throw tilingError('Input ' + width + 'x' + height + ' exceeds ' + MAX_INPUT_SIDE + 'px per side.', 'INPUT_TOO_LARGE');
    }
    const maxPixels = Math.min(opts.maxInputPixels || MAX_INPUT_PIXELS, MAX_INPUT_PIXELS);
    if (width * height > maxPixels) {
      throw tilingError('Input ' + width + 'x' + height + ' exceeds the ' + maxPixels + ' pixel limit.', 'INPUT_TOO_LARGE');
    }
    const maxBytes = Math.min(opts.maxEstimatedBytes || DEFAULT_MAX_ESTIMATED_BYTES, DEFAULT_MAX_ESTIMATED_BYTES);
    if (memory.totalBytes > maxBytes) {
      throw tilingError(
        'Estimated working set ' + Math.round(memory.totalBytes / 1048576) + ' MiB exceeds ' + Math.round(maxBytes / 1048576) + ' MiB.',
        'INPUT_TOO_LARGE'
      );
    }
  }

  /**
   * Tiled ×4 upscale. Resolves with a ProcessingResult (never rejects for processing errors).
   * Cancellation is cooperative between tiles via options.shouldCancel / options.signal.
   *
   * @param {object} frame ImageFrame
   * @param {{tileSize?:number, overlap?:number, session?:object, timeoutMs?:number,
   *   maxInputPixels?:number, maxEstimatedBytes?:number, onProgress?:Function,
   *   shouldCancel?:()=>boolean, signal?:AbortSignal}} [options]
   */
  function upscaleImageFrameX4Tiled(frame, options) {
    const d = deps();
    const opts = options || {};
    return d.sr.srRunExclusive(function () {
      return runTiled(d, frame, opts);
    });
  }

  async function runTiled(d, frame, opts) {
    const started = now();
    const timings = { initializeMs: 0, inferenceMs: 0, preprocessMs: 0, postprocessMs: 0, alphaMs: 0 };
    const step = { index: 0, methodId: d.sr.SR_METHOD_ID, ok: false, params: { scale: SCALE }, error: null };
    const meta = {
      adapter: 'super-resolution-tiled',
      methodId: d.sr.SR_METHOD_ID,
      modelId: d.ort.SR_MODEL.id,
      scale: SCALE,
      original: frame && frame.width ? { width: frame.width, height: frame.height } : null,
      output: null,
      timings: timings,
    };
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    let stage = 'validate';
    const emit = function (payload) {
      if (!onProgress) return;
      try {
        onProgress(payload);
      } catch (e) {
        // progress listeners must not affect processing
      }
    };
    const cancelled = function () {
      return (opts.signal && opts.signal.aborted) || (typeof opts.shouldCancel === 'function' && opts.shouldCancel() === true);
    };
    const checkCancel = function () {
      if (cancelled()) throw tilingError('Super-resolution request was cancelled.', 'CANCELLED');
    };

    let output = null;
    let run = null;
    try {
      const tileSize = opts.tileSize === undefined ? DEFAULT_TILE_SIZE : opts.tileSize;
      const overlap = opts.overlap === undefined ? DEFAULT_OVERLAP : opts.overlap;
      const src = d.sr.srReadSourcePixels(frame, d.frames);
      const plan = planTiles(src.width, src.height, tileSize, overlap);
      const memory = estimateTiledMemory(src.width, src.height, plan);
      meta.memoryEstimate = memory;
      meta.tiling = {
        tileSize: tileSize,
        overlap: overlap,
        overlapConvention: 'halo-per-side',
        cols: plan.cols,
        rows: plan.rows,
        totalTiles: plan.tiles.length,
        inferencePixels: plan.inferencePixels,
        overheadRatio: plan.inferencePixels / (src.width * src.height),
        maxTileWidth: plan.maxTileWidth,
        maxTileHeight: plan.maxTileHeight,
        completedTiles: 0,
      };
      enforceTiledLimits(src.width, src.height, opts, memory);
      checkCancel();

      stage = 'initialize';
      emit({ stage: 'initialize' });
      let t = now();
      await d.ort.ensureSuperResolutionSession(opts.session);
      timings.initializeMs = now() - t;
      const info = d.ort.getSuperResolutionState().sessionInfo;
      meta.executionProvider = info && info.executionProviders ? info.executionProviders[0] : null;
      meta.modelSha256 = info ? info.sha256 : null;

      const flags = d.sr.srScanRgba(src.data);
      meta.grayscale = flags.grayscale;
      meta.alpha = flags.opaque ? 'opaque' : 'bilinear';
      const outW = src.width * SCALE;
      const outH = src.height * SCALE;
      output = new Uint8ClampedArray(outW * outH * 4);
      const clamped = { below: 0, above: 0, nonFinite: 0 };
      const total = plan.tiles.length;
      let donePixels = 0;
      emit({ stage: 'tiling', totalTiles: total, completedTiles: 0, currentTile: 0, percent: 0 });

      for (const tile of plan.tiles) {
        checkCancel();
        const inp = tile.input;
        stage = 'inference';
        emit({
          stage: 'inference',
          totalTiles: total,
          completedTiles: tile.index,
          currentTile: tile.index + 1,
          percent: Math.round((donePixels / plan.inferencePixels) * 1000) / 10,
        });

        t = now();
        let tensor = d.sr.srRgbaRegionToRgbTensor(src.data, src.width, inp.x, inp.y, inp.w, inp.h);
        timings.preprocessMs += now() - t;
        run = await d.ort.runSuperResolution(tensor, [1, 3, inp.h, inp.w], { timeoutMs: opts.timeoutMs || DEFAULT_TILE_TIMEOUT_MS });
        tensor = null;
        timings.inferenceMs += run.elapsedMs;

        stage = 'postprocess';
        t = now();
        if (run.width !== inp.w * SCALE || run.height !== inp.h * SCALE) {
          throw tilingError('Tile output ' + run.width + 'x' + run.height + ' is not exactly ×4.', 'SR_INVALID_OUTPUT');
        }
        const crop = { x: tile.crop.x * SCALE, y: tile.crop.y * SCALE, w: tile.crop.w * SCALE, h: tile.crop.h * SCALE };
        d.sr.srWriteRgbTensorRegion(run.data, run.width, run.height, crop, output, outW, tile.core.x * SCALE, tile.core.y * SCALE, flags.grayscale, clamped);
        run.dispose();
        run = null;
        timings.postprocessMs += now() - t;

        donePixels += inp.w * inp.h;
        meta.tiling.completedTiles = tile.index + 1;
        emit({
          stage: 'tile-complete',
          totalTiles: total,
          completedTiles: tile.index + 1,
          currentTile: tile.index + 1,
          percent: Math.round((donePixels / plan.inferencePixels) * 1000) / 10,
        });
        if (tile.index + 1 < total) await yieldToEventLoop();
      }
      checkCancel();

      if (!flags.opaque) {
        stage = 'alpha';
        emit({ stage: 'alpha', totalTiles: total, completedTiles: total, percent: 100 });
        t = now();
        d.sr.srUpscaleAlphaInto(src.data, src.width, src.height, output, SCALE);
        timings.alphaMs = now() - t;
      }

      stage = 'postprocess';
      const outFrame = d.frames.createFrameFromBuffer(outW, outH, output);
      output = null;
      if (outFrame.width !== src.width * SCALE || outFrame.height !== src.height * SCALE) {
        throw tilingError('Output frame dimensions are not exactly ×4.', 'SR_INVALID_OUTPUT');
      }
      meta.output = { width: outW, height: outH };
      meta.clamped = clamped;
      meta.durationMs = now() - started;
      step.ok = true;
      return d.results.createSuccessResult(outFrame, [step], meta);
    } catch (err) {
      output = null;
      step.error = err && err.message ? err.message : String(err);
      meta.failedStage = stage;
      meta.durationMs = now() - started;
      return d.results.createErrorResult(
        { message: step.error, code: (err && err.code) || d.sr.srStageCode(stage), methodId: d.sr.SR_METHOD_ID },
        [step],
        meta
      );
    } finally {
      if (run && run.dispose) run.dispose();
    }
  }

  return {
    SR_TILE_SIZE: DEFAULT_TILE_SIZE,
    SR_TILE_OVERLAP: DEFAULT_OVERLAP,
    SR_TILED_MAX_INPUT_PIXELS: MAX_INPUT_PIXELS,
    SR_TILED_MAX_INPUT_SIDE: MAX_INPUT_SIDE,
    SR_TILED_MAX_ESTIMATED_BYTES: DEFAULT_MAX_ESTIMATED_BYTES,
    SR_TILE_SIZE_RANGE: [MIN_TILE_SIZE, MAX_TILE_SIZE],
    SR_TILE_MAX_OVERLAP: MAX_OVERLAP,
    planSuperResolutionTiles: planTiles,
    computeSuperResolutionTileCoverage: computeTileCoverage,
    estimateTiledSuperResolutionMemory: estimateTiledMemory,
    upscaleImageFrameX4Tiled: upscaleImageFrameX4Tiled,
  };
});
