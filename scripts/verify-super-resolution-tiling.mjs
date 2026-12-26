/**
 * LumaTrace Stage 4.2D — tiled Real-ESRGAN ×4 verification (real model, Node).
 * In-process checks of the tiled adapter against the untiled verified adapter, then the same
 * code path through the worker host and a real worker thread (progress, cooperative and hard
 * cancellation, repeated requests). Runs in a child process under a hard limit.
 *
 * Usage: node scripts/verify-super-resolution-tiling.mjs
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import { Worker } from 'worker_threads';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HARD_LIMIT_MS = 900000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (!process.env.LUMATRACE_SR_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_SR_CHILD: '1' },
  });
  if (result.error && result.error.code === 'ETIMEDOUT') {
    console.error(`\n✗ Verification killed after hard limit of ${HARD_LIMIT_MS}ms.`);
    process.exit(1);
  }
  if (result.error) {
    console.error(`\n✗ Failed to run verification child: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status === null ? 1 : result.status);
}

const require = createRequire(import.meta.url);
const frames = require(path.join(root, 'core', 'image-frame.js'));
require(path.join(root, 'core', 'result.js'));
const ORT = require(path.join(root, 'core', 'adapters', 'onnx-runtime-adapter.js'));
const SRA = require(path.join(root, 'core', 'adapters', 'super-resolution-adapter.js'));
const SRT = require(path.join(root, 'core', 'adapters', 'super-resolution-tiling.js'));
const HOST = require(path.join(root, 'core', 'workers', 'super-resolution-worker-core.js'));
const CLIENT = require(path.join(root, 'core', 'workers', 'super-resolution-client.js'));

const ENTRY_URL = pathToFileURL(path.join(root, 'scripts', 'sr', 'node-sr-worker.mjs'));
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const MODEL_PATH = path.join(root, 'vendor', 'models', 'realesr-general-x4v3', 'realesr-general-x4v3.onnx');
const INIT = {
  ortModuleUrl: pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href,
  wasmPaths: pathToFileURL(ORT_DIR).href + '/',
  modelUrl: pathToFileURL(MODEL_PATH).href,
};
const SESSION = {
  runtime: { moduleUrl: INIT.ortModuleUrl, wasmPaths: INIT.wasmPaths, numThreads: 1 },
  modelBytes: new Uint8Array(fs.readFileSync(MODEL_PATH)),
};
// Fixed before measuring (same target as scripts/sr/tile-overlap-experiment.mjs).
const TARGET = { maxAbs: 1, bandMae: 0.05 };
const OVERLAP = SRT.SR_TILE_OVERLAP;

let passed = 0;
let failed = 0;
const memory = {};
const liveWorkers = new Set();
const clients = [];
const timings = {};

async function check(name, fn) {
  const started = performance.now();
  try {
    const detail = await fn();
    passed += 1;
    console.log(`  ✓ ${name} (${Math.round(performance.now() - started)}ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name}\n      ${err.stack || err.message}`);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(typeof message === 'function' ? message() : message);
}

function mem(label) {
  const m = process.memoryUsage();
  const mb = (n) => Math.round((n / 1048576) * 10) / 10;
  memory[label] = { rssMB: mb(m.rss), heapUsedMB: mb(m.heapUsed), arrayBuffersMB: mb(m.arrayBuffers) };
}

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Smooth gradients, texture, edges and mild noise — deterministic. */
function photoLike(w, h, seed = 7, alpha) {
  const rnd = lcg(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const n = (rnd() - 0.5) * 18;
      const edge = (x * 3 + y * 2) % 97 < 40 ? 50 : 0;
      data[p] = 110 + 80 * Math.sin(x / 13) * Math.cos(y / 17) + edge + n;
      data[p + 1] = 90 + 60 * Math.sin((x + y) / 23) + (((x >> 3) ^ (y >> 3)) & 1) * 30 + n;
      data[p + 2] = 140 + 70 * Math.cos(x / 31 - y / 19) - edge * 0.6 + n;
      data[p + 3] = alpha ? alpha(x, y) : 255;
    }
  }
  return frames.createFrameFromBuffer(w, h, data);
}

/** Worst case for seams: hard high-contrast edges and dense noise. */
function stress(w, h, seed = 11) {
  const rnd = lcg(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const x = i % w;
    const y = (i / w) | 0;
    const on = (((x >> 1) ^ (y >> 2)) & 1) === 1;
    data[i * 4] = on ? 250 : 5;
    data[i * 4 + 1] = rnd() * 255;
    data[i * 4 + 2] = (x * 7 + y * 13) & 255;
    data[i * 4 + 3] = 255;
  }
  return frames.createFrameFromBuffer(w, h, data);
}

function grayFrame(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const v = ((i % w) * 5 + ((i / w) | 0) * 3) & 255;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return frames.createFrameFromBuffer(w, h, data);
}

function okImage(result, w, h) {
  if (!result || !result.ok) {
    const e = result && result.errors && result.errors[0];
    throw new Error(e ? `${e.code}: ${e.message}` : 'no result');
  }
  const img = result.image;
  assert(img.width === w * 4 && img.height === h * 4, `output ${img.width}x${img.height}, expected ${w * 4}x${h * 4}`);
  assert(img.data.length === w * h * 64, 'RGBA length');
  return img;
}

/** Every output pixel written exactly once: opaque input ⇒ every alpha byte must be 255. */
function assertFullyWritten(img) {
  let unwritten = 0;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 255) unwritten += 1;
  assert(unwritten === 0, `${unwritten} output pixels not written`);
}

/** RGB comparison; band = output pixels within 8 px of an internal tile seam. */
function compare(a, b, width, height, plan) {
  const outW = width * 4;
  const seamsX = [];
  const seamsY = [];
  for (let c = 1; c < plan.cols; c += 1) seamsX.push(c * plan.tileSize * 4);
  for (let r = 1; r < plan.rows; r += 1) seamsY.push(r * plan.tileSize * 4);
  const near = (v, seams) => seams.some((s) => Math.abs(v - s) <= 8);
  let maxAbs = 0;
  let sum = 0;
  let diffCount = 0;
  let bandSum = 0;
  let bandN = 0;
  for (let y = 0; y < height * 4; y += 1) {
    const ny = near(y, seamsY);
    for (let x = 0; x < outW; x += 1) {
      const band = ny || near(x, seamsX);
      const p = (y * outW + x) * 4;
      for (let k = 0; k < 3; k += 1) {
        const d = Math.abs(a[p + k] - b[p + k]);
        if (d > maxAbs) maxAbs = d;
        if (d) diffCount += 1;
        sum += d;
        if (band) {
          bandSum += d;
          bandN += 1;
        }
      }
    }
  }
  const n = width * height * 16 * 3;
  return { maxAbs, mae: sum / n, bandMae: bandN ? bandSum / bandN : 0, diffCount, identical: sum === 0 };
}

function describe(c) {
  return c.identical ? 'byte-identical RGB' : `max |Δ| ${c.maxAbs}, MAE ${c.mae.toFixed(5)}, band MAE ${c.bandMae.toFixed(5)}, ${c.diffCount} values differ`;
}

async function untiled(frame) {
  const r = await SRA.upscaleImageFrameX4(frame, { session: SESSION, maxInputPixels: 512 * 512, timeoutMs: 300000 });
  return okImage(r, frame.width, frame.height);
}

async function tiled(frame, opts) {
  const r = await SRT.upscaleImageFrameX4Tiled(frame, Object.assign({ session: SESSION }, opts || {}));
  return r;
}

console.log(`LumaTrace Stage 4.2D — tiled Super-Resolution verification`);
console.log(`Default tile ${SRT.SR_TILE_SIZE}px core, overlap ${OVERLAP}px halo per side (neighbours share ${2 * OVERLAP}px)\n`);
mem('start');

// ------------------------------------------------------------------ in-process, real model
console.log('Single-tile images are identical to untiled inference');
for (const [w, h] of [[1, 1], [3, 5], [100, 60], [256, 256]]) {
  await check(`${w}×${h} → ${w * 4}×${h * 4}, 1 tile, byte-identical to untiled`, async () => {
    const frame = photoLike(w, h, w * 31 + h);
    const ref = await untiled(frame);
    const r = await tiled(frame);
    const img = okImage(r, w, h);
    assert(r.meta.tiling.totalTiles === 1, `tiles ${r.meta.tiling.totalTiles}`);
    for (let i = 0; i < img.data.length; i += 1) if (img.data[i] !== ref.data[i]) throw new Error(`byte ${i} differs`);
    if (w === 256) timings.single256 = r.meta.timings.inferenceMs;
    return `${img.data.length} bytes identical`;
  });
}
mem('afterSingle');

console.log('\nMulti-tile images: exact ×4, full coverage, seams vs untiled reference');
let progress257 = [];
await check('257×257 (default tiles → 2×2 with partial edge tiles) matches untiled within target', async () => {
  const frame = photoLike(257, 257, 3);
  const ref = await untiled(frame);
  progress257 = [];
  const r = await tiled(frame, { onProgress: (p) => progress257.push(Object.assign({}, p)) });
  const img = okImage(r, 257, 257);
  assertFullyWritten(img);
  const plan = SRT.planSuperResolutionTiles(257, 257, SRT.SR_TILE_SIZE, OVERLAP);
  const cov = SRT.computeSuperResolutionTileCoverage(plan, 257, 257);
  assert(cov.missing === 0 && cov.duplicated === 0, JSON.stringify(cov));
  assert(r.meta.tiling.totalTiles === 4 && r.meta.tiling.overlapConvention === 'halo-per-side', JSON.stringify(r.meta.tiling));
  const c = compare(img.data, ref.data, 257, 257, plan);
  assert(c.maxAbs <= TARGET.maxAbs && c.bandMae <= TARGET.bandMae, describe(c));
  return `${describe(c)}; overhead ×${r.meta.tiling.overheadRatio.toFixed(2)}`;
});
await check('progress: per-tile events, real counts, monotonic area-weighted percent', async () => {
  const stages = progress257.map((p) => p.stage);
  assert(stages[0] === 'initialize' && stages[1] === 'tiling', `stages ${stages}`);
  const done = progress257.filter((p) => p.stage === 'tile-complete');
  const starts = progress257.filter((p) => p.stage === 'inference');
  assert(done.length === 4 && starts.length === 4, `inference ${starts.length}, complete ${done.length}`);
  done.forEach((p, i) => assert(p.completedTiles === i + 1 && p.totalTiles === 4 && p.currentTile === i + 1, JSON.stringify(p)));
  starts.forEach((p, i) => assert(p.completedTiles === i && p.currentTile === i + 1, JSON.stringify(p)));
  let last = -1;
  for (const p of progress257) {
    if (p.percent === undefined) continue;
    assert(p.percent >= last, `percent went backwards: ${last} → ${p.percent}`);
    last = p.percent;
  }
  assert(done[3].percent === 100 && done[0].percent < 100, `percents ${done.map((p) => p.percent)}`);
  return done.map((p) => `${p.percent}%`).join(' → ');
});
for (const [w, h, label] of [[300, 120, 'non-square'], [131, 389, 'odd portrait']]) {
  await check(`${w}×${h} (${label}) → exactly ${w * 4}×${h * 4}, matches untiled within target`, async () => {
    const frame = photoLike(w, h, w + h);
    const ref = await untiled(frame);
    const r = await tiled(frame);
    const img = okImage(r, w, h);
    assertFullyWritten(img);
    const plan = SRT.planSuperResolutionTiles(w, h, SRT.SR_TILE_SIZE, OVERLAP);
    const c = compare(img.data, ref.data, w, h, plan);
    assert(c.maxAbs <= TARGET.maxAbs && c.bandMae <= TARGET.bandMae, describe(c));
    return `${plan.cols}×${plan.rows} tiles, ${describe(c)}`;
  });
}
for (const [name, make] of [['photo-like', (w, h) => photoLike(w, h, 5)], ['high-contrast stress', (w, h) => stress(w, h)]]) {
  await check(`seams with tileSize 64 (4×3 tiles, 6 internal seams) on ${name} 200×136`, async () => {
    const frame = make(200, 136);
    const ref = await untiled(frame);
    const r = await tiled(frame, { tileSize: 64 });
    const img = okImage(r, 200, 136);
    assertFullyWritten(img);
    const plan = SRT.planSuperResolutionTiles(200, 136, 64, OVERLAP);
    const c = compare(img.data, ref.data, 200, 136, plan);
    assert(c.maxAbs <= TARGET.maxAbs && c.bandMae <= TARGET.bandMae, describe(c));
    return describe(c);
  });
}
await check('without overlap the same seams are visible (control: verifies the comparison detects seams)', async () => {
  const frame = photoLike(200, 136, 5);
  const ref = await untiled(frame);
  const r = await tiled(frame, { tileSize: 64, overlap: 0 });
  const c = compare(okImage(r, 200, 136).data, ref.data, 200, 136, SRT.planSuperResolutionTiles(200, 136, 64, 0));
  assert(c.maxAbs > TARGET.maxAbs && c.bandMae > TARGET.bandMae, describe(c));
  return describe(c);
});
mem('afterSeams');

console.log('\nAlpha and grayscale');
await check('RGBA 300×80 with transparent region: alpha equals the verified bilinear reference', async () => {
  const frame = photoLike(300, 80, 9, (x, y) => (x < 40 ? 0 : x > 260 ? 255 : Math.min(255, (x * 3 + y * 5) & 255)));
  const ref = await untiled(frame);
  const r = await tiled(frame);
  const img = okImage(r, 300, 80);
  assert(r.meta.alpha === 'bilinear' && r.meta.tiling.totalTiles === 2, `${r.meta.alpha}, ${r.meta.tiling.totalTiles}`);
  const alphaRef = new Uint8ClampedArray(img.data.length);
  SRA.srUpscaleAlphaInto(frame.data, 300, 80, alphaRef, 4);
  let alphaDiff = 0;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== alphaRef[i] || img.data[i] !== ref.data[i]) alphaDiff += 1;
  assert(alphaDiff === 0, `alpha differs at ${alphaDiff} pixels`);
  const c = compare(img.data, ref.data, 300, 80, SRT.planSuperResolutionTiles(300, 80, SRT.SR_TILE_SIZE, OVERLAP));
  assert(c.maxAbs <= TARGET.maxAbs, describe(c));
  assert(img.data[3] === 0, 'fully transparent source must stay transparent');
  return `alpha exact; RGB ${describe(c)}`;
});
await check('grayscale 270×40 stays grayscale across tiles (R=G=B everywhere)', async () => {
  const r = await tiled(grayFrame(270, 40));
  const img = okImage(r, 270, 40);
  assert(r.meta.grayscale === true && r.meta.tiling.totalTiles === 2, 'meta');
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i] !== img.data[i + 1] || img.data[i] !== img.data[i + 2]) throw new Error(`pixel ${i / 4} not gray`);
  }
  return 'all pixels gray';
});

console.log('\nCooperative cancellation (in-process)');
await check('shouldCancel after the first tile stops before the next tile; no output', async () => {
  const events = [];
  let cancel = false;
  const r = await tiled(photoLike(384, 128, 2), {
    tileSize: 128,
    shouldCancel: () => cancel,
    onProgress: (p) => {
      events.push(p.stage);
      if (p.stage === 'tile-complete') cancel = true;
    },
  });
  assert(r.ok === false && r.errors[0].code === 'CANCELLED' && r.image === null, JSON.stringify(r.errors));
  assert(events.filter((s) => s === 'inference').length === 1, `tiles started: ${events}`);
  assert(r.meta.tiling.completedTiles === 1 && r.meta.tiling.totalTiles === 3, JSON.stringify(r.meta.tiling));
  return `${r.errors[0].message} (completed ${r.meta.tiling.completedTiles} of ${r.meta.tiling.totalTiles} tiles)`;
});
await check('AbortSignal aborted during a tile stops after that tile', async () => {
  const ac = new AbortController();
  let started = 0;
  const r = await tiled(photoLike(384, 128, 2), {
    tileSize: 128,
    signal: ac.signal,
    onProgress: (p) => {
      if (p.stage === 'inference') {
        started += 1;
        if (started === 2) ac.abort();
      }
    },
  });
  assert(r.ok === false && r.errors[0].code === 'CANCELLED', JSON.stringify(r.errors));
  assert(started === 2, `tiles started ${started}`);
  return 'stopped after tile 2 of 3';
});

console.log('\nWorker host (in-process, real model): a cancelled request never returns SUCCESS');
function realHost(onPost) {
  const sent = [];
  const host = HOST.createSuperResolutionWorkerHost({
    post: (m) => {
      sent.push(m);
      if (onPost) onPost(m, host);
    },
    lumaTrace: globalThis.LumaTrace,
    allowFileUrls: true,
    fetchModel: async (url) => {
      const b = await fs.promises.readFile(new URL(url));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
  });
  const waitFor = async (pred, ms = 120000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const hit = sent.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('Timed out waiting for host message');
  };
  return { host, sent, waitFor };
}
const frameMsg = (frame) => ({ width: frame.width, height: frame.height, buffer: new Uint8ClampedArray(frame.data).buffer });
await check('CANCEL after the first tile → ERROR CANCELLED, no SUCCESS, worker stays usable', async () => {
  const h = realHost((m, host) => {
    if (m.requestId === 'u1' && m.type === 'PROGRESS' && m.stage === 'tile-complete' && m.completedTiles === 1) {
      host.handleMessage({ type: 'CANCEL', requestId: 'u1' });
    }
  });
  h.host.handleMessage({ type: 'INIT', requestId: 'i1', config: INIT });
  h.host.handleMessage({ type: 'UPSCALE', requestId: 'u1', frame: frameMsg(photoLike(384, 128, 2)), options: { tileSize: 128 } });
  const e = await h.waitFor((m) => m.requestId === 'u1' && m.type !== 'PROGRESS');
  assert(e.type === 'ERROR' && e.error.code === 'CANCELLED', JSON.stringify(e));
  const tiles = h.sent.filter((m) => m.requestId === 'u1' && m.stage === 'inference').length;
  assert(tiles === 1, `tiles started ${tiles}`);
  h.host.handleMessage({ type: 'UPSCALE', requestId: 'u2', frame: frameMsg(photoLike(20, 20, 1)) });
  const ok = await h.waitFor((m) => m.requestId === 'u2' && m.type !== 'PROGRESS');
  assert(ok.type === 'SUCCESS' && ok.worker.sessionLoads === 1, JSON.stringify(ok.error || ok.worker));
  assert(!h.sent.some((m) => m.requestId === 'u1' && m.type === 'SUCCESS'), 'SUCCESS sent for cancelled request');
  return 'cancelled after 1/3 tiles; next request succeeded, sessionLoads 1';
});
await check('CANCEL arriving during the final tile still yields CANCELLED, never SUCCESS', async () => {
  const h = realHost((m, host) => {
    if (m.requestId === 'v1' && m.type === 'PROGRESS' && m.stage === 'inference' && m.currentTile === m.totalTiles) {
      host.handleMessage({ type: 'CANCEL', requestId: 'v1' });
    }
  });
  h.host.handleMessage({ type: 'INIT', requestId: 'i2', config: INIT });
  h.host.handleMessage({ type: 'UPSCALE', requestId: 'v1', frame: frameMsg(photoLike(160, 60, 4)), options: { tileSize: 128 } });
  const e = await h.waitFor((m) => m.requestId === 'v1' && m.type !== 'PROGRESS');
  assert(e.type === 'ERROR' && e.error.code === 'CANCELLED', JSON.stringify(e));
  const done = h.sent.filter((m) => m.requestId === 'v1' && m.stage === 'tile-complete').length;
  assert(done === 2, `tiles completed ${done}`);
  return 'all tiles ran, output discarded';
});
await ORT.releaseSuperResolutionSession();
ORT.resetSuperResolutionForTests();
mem('afterInProcess');

// ------------------------------------------------------------------ real worker thread
function nodeWorkerFactory() {
  return (handlers) => {
    const w = new Worker(ENTRY_URL, { workerData: {} });
    liveWorkers.add(w);
    w.on('message', handlers.onMessage);
    w.on('error', handlers.onError);
    w.on('exit', (code) => {
      liveWorkers.delete(w);
      handlers.onExit(code);
    });
    return { postMessage: (m, t) => w.postMessage(m, t), terminate: () => void w.terminate() };
  };
}
function newClient(extra) {
  const c = CLIENT.createSuperResolutionWorkerClient(
    Object.assign({ createWorker: nodeWorkerFactory(), init: INIT, initTimeoutMs: 60000, requestTimeoutMs: 300000 }, extra)
  );
  clients.push(c);
  return c;
}
async function waitIdle(c, ms = 30000) {
  const end = Date.now() + ms;
  while (c.getState().drainingRequestId && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  assert(!c.getState().drainingRequestId, 'client still draining');
}
async function rejectsWith(promise, code) {
  try {
    await promise;
  } catch (err) {
    assert(err.code === code, `Expected ${code}, got ${err.code}: ${err.message}`);
    return err;
  }
  throw new Error(`Expected rejection with ${code}, but it resolved.`);
}

console.log('\nWorker thread (real model): progress, cancellation, repeated requests, memory');
const client = newClient({ cancelGraceMs: 30000 });
await check('tiled request through the worker reports forwarded per-tile progress', async () => {
  await client.initialize();
  const events = [];
  const r = await client.upscale(photoLike(300, 120, 8), { onProgress: (p) => events.push(p) }).promise;
  okImage(r, 300, 120);
  const done = events.filter((p) => p.stage === 'tile-complete');
  assert(done.length === 2 && done[1].percent === 100 && done[1].completedTiles === 2 && done[1].totalTiles === 2, JSON.stringify(done));
  assert(events.every((p) => typeof p.requestId === 'string' && p.requestId === events[0].requestId), 'requestId');
  assert(r.meta.tiling.totalTiles === 2 && r.meta.worker.sessionLoads === 1, JSON.stringify(r.meta.worker));
  return events.map((p) => p.stage + (p.percent !== undefined ? `@${p.percent}` : '')).join(', ');
});
await check('cooperative cancel between tiles: immediate rejection, worker and model kept', async () => {
  let cancelAt = 0;
  const task = client.upscale(photoLike(384, 128, 2), {
    tileSize: 128,
    onProgress: (p) => {
      if (p.stage === 'tile-complete' && p.completedTiles === 1 && !cancelAt) {
        cancelAt = performance.now();
        task.cancel();
      }
    },
  });
  await rejectsWith(task.promise, 'CANCELLED');
  const latency = performance.now() - cancelAt;
  const drainStart = performance.now();
  await waitIdle(client);
  const drain = performance.now() - drainStart;
  const st = client.getState().stats;
  assert(st.cooperativeCancels === 1 && st.workersTerminated === 0 && st.cancelFallbacks === 0, JSON.stringify(st));
  assert(latency < 50, `rejection latency ${latency}ms`);
  const r = await client.upscale(photoLike(24, 24, 1)).promise;
  okImage(r, 24, 24);
  assert(r.meta.worker.sessionLoads === 1 && client.getState().stats.workersCreated === 1, JSON.stringify(r.meta.worker));
  return `rejected in ${latency.toFixed(1)}ms, worker acknowledged after ${Math.round(drain)}ms, same worker reused`;
});
await check('grace-period fallback terminates a worker stuck in a long tile', async () => {
  const c = newClient({ cancelGraceMs: 300 });
  await c.initialize();
  const task = c.upscale(photoLike(256, 256, 6), { onProgress: (p) => p.stage === 'inference' && setTimeout(() => task.cancel(), 200) });
  await rejectsWith(task.promise, 'CANCELLED');
  await new Promise((r) => setTimeout(r, 600));
  const st = c.getState();
  assert(st.stats.cancelFallbacks === 1 && st.stats.workersTerminated === 1 && !st.workerAlive, JSON.stringify(st.stats));
  c.dispose();
  return 'terminated after 300ms grace (tile needs ~9s)';
});
await check('hard cancel terminates immediately', async () => {
  const c = newClient();
  await c.initialize();
  const task = c.upscale(photoLike(256, 256, 6), { onProgress: (p) => p.stage === 'inference' && setTimeout(() => task.cancel({ hard: true }), 100) });
  await rejectsWith(task.promise, 'CANCELLED');
  const st = c.getState();
  assert(st.stats.workersTerminated === 1 && st.stats.cancelFallbacks === 0 && !st.workerAlive, JSON.stringify(st.stats));
  c.dispose();
  return 'worker terminated without waiting';
});
await check('6 repeated multi-tile requests: one session, bounded memory', async () => {
  await client.upscale(photoLike(160, 100, 1), { tileSize: 64 }).promise;
  if (global.gc) global.gc();
  const rss0 = process.memoryUsage().rss;
  let last = null;
  for (let i = 0; i < 6; i += 1) {
    last = await client.upscale(photoLike(160, 100, i + 2), { tileSize: 64 }).promise;
    okImage(last, 160, 100);
    assertFullyWritten(last.image);
  }
  const growth = (process.memoryUsage().rss - rss0) / 1048576;
  const st = client.getState();
  assert(last.meta.tiling.totalTiles === 6 && last.meta.worker.sessionLoads === 1, JSON.stringify(last.meta.worker));
  assert(st.stats.workersCreated === 1 && st.queued === 0 && st.activeRequestId === null, JSON.stringify(st));
  assert(growth < 64, `rss grew ${growth.toFixed(1)} MB`);
  mem('afterRepeated');
  return `rss change ${growth.toFixed(1)} MB, ${last.meta.tiling.totalTiles} tiles each`;
});
await check('512×512 → 2048×2048 through the worker (4 tiles), full coverage', async () => {
  const r = await client.upscale(photoLike(512, 512, 12)).promise;
  const img = okImage(r, 512, 512);
  assertFullyWritten(img);
  mem('after512');
  const m = r.meta.memoryEstimate;
  timings.t512 = r.meta;
  return `total ${Math.round(r.meta.durationMs)}ms, inference ${Math.round(r.meta.timings.inferenceMs)}ms, ${r.meta.tiling.totalTiles} tiles, overhead ×${r.meta.tiling.overheadRatio.toFixed(2)}, estimate ${Math.round(m.totalBytes / 1048576)} MiB`;
});

for (const c of clients) c.dispose();
await check('all worker threads have exited', async () => {
  const end = Date.now() + 5000;
  while (liveWorkers.size && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  assert(liveWorkers.size === 0, `${liveWorkers.size} worker(s) still alive`);
  return 'no live workers';
});
mem('end');

console.log('\nMemory (MB, whole process incl. worker threads):');
for (const [label, m] of Object.entries(memory)) {
  console.log(`  ${label.padEnd(15)} rss ${m.rssMB}  heap ${m.heapUsedMB}  arrayBuffers ${m.arrayBuffersMB}`);
}
console.log('\n----------------------------------------');
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
