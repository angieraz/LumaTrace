/**
 * Stage 5.2E — experimental tiled NAFNet runner (research only).
 * Uses production pad/crop/session helpers but does NOT modify the production adapter API.
 */
import { planNafnetTiles, computeNafnetTileCoverage, seamPixelIndices } from './nafnet-tile-plan.mjs';

/**
 * @param {object} NA — LumaTrace NAFNet adapter exports
 * @param {object} gates — quality gate exports
 * @param {object} ort — ORT API (with Tensor)
 * @param {object} session — InferenceSession
 */
export async function runFullFrameRaw(NA, ort, session, inputNchw, height, width) {
  const prepared = NA.padNchwZero(inputNchw, height, width, NA.NAFNET_MODEL.padderSize);
  const feeds = {
    [NA.NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
  };
  const t0 = performance.now();
  const outMap = await session.run(feeds);
  const inferenceMs = performance.now() - t0;
  const rawPadded = outMap[NA.NAFNET_MODEL.outputName].data;
  const raw = NA.cropNchw(rawPadded, prepared.dims[2], prepared.dims[3], height, width);
  return {
    rawNchw: raw instanceof Float32Array ? raw : new Float32Array(raw),
    inferenceMs,
    padding: { padH: prepared.padH, padW: prepared.padW },
  };
}

function extractPatchNchw(src, srcW, srcH, x, y, w, h) {
  const planeSrc = srcW * srcH;
  const planeDst = w * h;
  const out = new Float32Array(3 * planeDst);
  for (let c = 0; c < 3; c += 1) {
    for (let row = 0; row < h; row += 1) {
      const srcOff = c * planeSrc + (y + row) * srcW + x;
      const dstOff = c * planeDst + row * w;
      out.set(src.subarray(srcOff, srcOff + w), dstOff);
    }
  }
  return out;
}

function writeCoreNchw(dst, dstW, dstH, srcPatch, patchW, patchH, crop, core) {
  const planeDst = dstW * dstH;
  const planeSrc = patchW * patchH;
  for (let c = 0; c < 3; c += 1) {
    for (let row = 0; row < crop.h; row += 1) {
      const srcOff = c * planeSrc + (crop.y + row) * patchW + crop.x;
      const dstOff = c * planeDst + (core.y + row) * dstW + core.x;
      dst.set(srcPatch.subarray(srcOff, srcOff + crop.w), dstOff);
    }
  }
}

/**
 * Tiled inference into a full raw NCHW buffer.
 * Rejects immediately if any tile fails quality gates (on that tile's core crop).
 */
export async function runTiledRaw(NA, gates, ort, session, inputNchw, height, width, options) {
  const tileSize = options.tileSize;
  const overlap = options.overlap;
  const plan = planNafnetTiles(width, height, tileSize, overlap);
  const coverage = computeNafnetTileCoverage(plan, width, height);
  if (coverage.missing || coverage.duplicated) {
    return {
      ok: false,
      code: 'TILE_COVERAGE',
      message: `Coverage missing=${coverage.missing} duplicated=${coverage.duplicated}`,
      plan,
      coverage,
    };
  }

  const out = new Float32Array(3 * width * height);
  const tileReports = [];
  let inferenceMs = 0;

  for (const tile of plan.tiles) {
    const patchIn = extractPatchNchw(
      inputNchw,
      width,
      height,
      tile.input.x,
      tile.input.y,
      tile.input.w,
      tile.input.h
    );
    const prepared = NA.padNchwZero(patchIn, tile.input.h, tile.input.w, NA.NAFNET_MODEL.padderSize);
    const feeds = {
      [NA.NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
    };
    const t0 = performance.now();
    const outMap = await session.run(feeds);
    inferenceMs += performance.now() - t0;
    const rawPadded = outMap[NA.NAFNET_MODEL.outputName].data;
    const patchOut = NA.cropNchw(rawPadded, prepared.dims[2], prepared.dims[3], tile.input.h, tile.input.w);

    // Gate on the full inference patch (includes halo) — catches tile-local blow-ups
    const gatePatch = gates.evaluateNafnetQualityGates(patchOut, {
      height: tile.input.h,
      width: tile.input.w,
      inputNchw: patchIn,
    });
    tileReports.push({
      index: tile.index,
      input: tile.input,
      core: tile.core,
      gate: {
        decision: gatePatch.decision,
        accepted: gatePatch.accepted,
        clipPct: gatePatch.analysis.clipPct,
        maxAbs: gatePatch.analysis.maxAbs,
      },
    });
    if (!gatePatch.accepted) {
      return {
        ok: false,
        code: 'NAFNET_QUALITY_REJECTED',
        message: `Tile ${tile.index} failed quality gates: ${gatePatch.decision}`,
        plan,
        coverage,
        tileReports,
        failedTile: tile.index,
        inferenceMs,
      };
    }

    writeCoreNchw(out, width, height, patchOut, tile.input.w, tile.input.h, tile.crop, tile.core);
  }

  const gateFull = gates.evaluateNafnetQualityGates(out, {
    height,
    width,
    inputNchw,
  });
  if (!gateFull.accepted) {
    return {
      ok: false,
      code: 'NAFNET_QUALITY_REJECTED',
      message: 'Reconstructed image failed quality gates: ' + gateFull.decision,
      plan,
      coverage,
      tileReports,
      fullGate: gateFull,
      inferenceMs,
      rawNchw: out,
    };
  }

  return {
    ok: true,
    rawNchw: out,
    plan,
    coverage,
    tileReports,
    fullGate: gateFull,
    inferenceMs,
    seamIndices: seamPixelIndices(plan, width, height),
  };
}

export function diffStats(a, b, height, width, seamIndices) {
  const n = 3 * height * width;
  let sum = 0;
  let max = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const d = Math.abs(a[i] - b[i]);
    sum += d;
    sumSq += d * d;
    if (d > max) max = d;
  }
  let seamSum = 0;
  let seamMax = 0;
  let seamCount = 0;
  if (seamIndices && seamIndices.length) {
    const plane = height * width;
    for (const pix of seamIndices) {
      for (let c = 0; c < 3; c += 1) {
        const d = Math.abs(a[c * plane + pix] - b[c * plane + pix]);
        seamSum += d;
        if (d > seamMax) seamMax = d;
        seamCount += 1;
      }
    }
  }
  return {
    maxAbs: max,
    meanAbs: sum / n,
    rmse: Math.sqrt(sumSq / n),
    seamMaxAbs: seamCount ? seamMax : null,
    seamMeanAbs: seamCount ? seamSum / seamCount : null,
    seamPixels: seamIndices ? seamIndices.length : 0,
  };
}

export function nchwToHwc(nchw, h, w) {
  const plane = h * w;
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i += 1) {
    out[i * 3] = nchw[i];
    out[i * 3 + 1] = nchw[plane + i];
    out[i * 3 + 2] = nchw[2 * plane + i];
  }
  return out;
}
