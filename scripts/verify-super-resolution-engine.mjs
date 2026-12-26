/**
 * LumaTrace Stage 4.2E — AI Upscale ×4 through the enhancement engine (real worker, real model).
 * Loads the same core modules as the app, injects a worker_threads factory into the engine's
 * Super-Resolution provider and exercises registry → pipeline → worker → ProcessingResult.
 * Runs in a child process under a hard limit.
 *
 * Usage: node scripts/verify-super-resolution-engine.mjs
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import { Worker } from 'worker_threads';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HARD_LIMIT_MS = 600000;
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
for (const file of [
  'image-io.js', 'analysis.js', 'enhance.js', 'export.js', 'image-frame.js', 'result.js', 'registry.js', 'pipeline.js',
  'opencv/opencv-loader.js', 'adapters/opencv-adapter.js', 'methods/builtin.js', 'methods/clahe.js',
  'methods/opencv-filter-utils.js', 'methods/median-blur.js', 'methods/gaussian-blur.js', 'methods/bilateral-filter.js',
  'methods/denoising.js', 'methods/unsharp-mask.js', 'methods/deblurring.js',
  'workers/super-resolution-client.js', 'methods/super-resolution.js', 'engine.js',
]) {
  require(path.join(root, 'core', file));
}
const LT = globalThis.LumaTrace;
// In-process reference only (never used by the engine path).
require(path.join(root, 'core', 'adapters', 'onnx-runtime-adapter.js'));
require(path.join(root, 'core', 'adapters', 'super-resolution-adapter.js'));
require(path.join(root, 'core', 'adapters', 'super-resolution-tiling.js'));

const ENTRY_URL = pathToFileURL(path.join(root, 'scripts', 'sr', 'node-sr-worker.mjs'));
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const MODEL_PATH = path.join(root, 'vendor', 'models', 'realesr-general-x4v3', 'realesr-general-x4v3.onnx');
const INIT = {
  ortModuleUrl: pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href,
  wasmPaths: pathToFileURL(ORT_DIR).href + '/',
  modelUrl: pathToFileURL(MODEL_PATH).href,
};

let passed = 0;
let failed = 0;
const liveWorkers = new Set();
const clients = [];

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

function makeClient(extra) {
  const c = LT.createSuperResolutionWorkerClient(
    Object.assign({ createWorker: nodeWorkerFactory(), init: INIT, initTimeoutMs: 60000, requestTimeoutMs: 300000 }, extra)
  );
  clients.push(c);
  return c;
}

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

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
  return LT.createFrameFromBuffer(w, h, data);
}

function okX4(result, w, h) {
  if (!result || !result.ok) {
    const e = result && result.errors && result.errors[0];
    throw new Error(e ? `${e.code}: ${e.message}` : 'no result');
  }
  assert(result.image.width === w * 4 && result.image.height === h * 4, `output ${result.image.width}x${result.image.height}`);
  assert(result.image.data.length === w * h * 64, 'RGBA length');
  return result.meta.methodMeta['ai-upscale-x4'];
}

function failedWith(result, code) {
  assert(result && result.ok === false, () => `expected failure ${code}, got ok=${result && result.ok}`);
  assert(result.image === null, 'failed result must not carry an image');
  assert(result.errors[0].code === code, () => `expected ${code}, got ${result.errors[0].code}: ${result.errors[0].message}`);
  return result.errors[0];
}

console.log('LumaTrace Stage 4.2E — AI Upscale ×4 engine integration (real worker, real model)\n');

const created = [];
const engine = LT.createEnhancementEngine({
  superResolution: { createClient: () => { const c = makeClient(); created.push(c); return c; } },
});
const client = () => created[created.length - 1];

console.log('Registry');
await check('ai-upscale-x4 is listed next to the existing methods', async () => {
  const ids = engine.listMethods().map((m) => m.id);
  for (const id of ['ai-upscale-x4', 'balanced', 'clahe', 'median-blur', 'gaussian-blur', 'bilateral-filter', 'unsharp-mask', 'sharp']) {
    assert(ids.includes(id), `missing ${id}`);
  }
  const m = engine.listMethods().find((x) => x.id === 'ai-upscale-x4');
  assert(m.name === 'AI Upscale ×4' && m.category === 'Super Resolution', JSON.stringify(m));
  assert(created.length === 0, 'registration must not start a worker');
  return `${ids.length} methods, no worker started`;
});

console.log('\nrunMethod / runPipeline through the real worker');
let first = null;
await check('runMethod RGB 96×72 → exactly 384×288 with complete metadata', async () => {
  const frame = photoLike(96, 72, 3);
  first = { frame, result: await engine.runMethod(frame, 'ai-upscale-x4') };
  const m = okX4(first.result, 96, 72);
  assert(m.modelSha256 === LT.SR_MODEL.sha256 && m.modelId === 'realesr-general-x4v3', `model ${m.modelId} ${m.modelSha256}`);
  assert(m.executionProvider === 'wasm' && m.scale === 4, `${m.executionProvider} ×${m.scale}`);
  assert(m.tileSize === 256 && m.overlap === 32 && m.tileCount === 1, `${m.tileSize}/${m.overlap}/${m.tileCount}`);
  assert(m.original.width === 96 && m.output.width === 384 && m.output.height === 288, 'dims meta');
  assert(m.durationMs > 0 && m.worker.sessionLoads === 1, 'duration / sessionLoads');
  assert(first.result.steps.length === 1 && first.result.steps[0].ok && first.result.meta.methodIds[0] === 'ai-upscale-x4', 'steps');
  return `${Math.round(m.durationMs)}ms (worker ${Math.round(m.workerDurationMs)}ms, inference ${Math.round(m.timings.inferenceMs)}ms), sha ${m.modelSha256.slice(0, 12)}…`;
});
await check('engine output is byte-identical to the verified tiled adapter', async () => {
  const ref = await LT.upscaleImageFrameX4Tiled(first.frame, {
    session: { runtime: { moduleUrl: INIT.ortModuleUrl, wasmPaths: INIT.wasmPaths, numThreads: 1 }, modelBytes: new Uint8Array(fs.readFileSync(MODEL_PATH)) },
  });
  assert(ref.ok, 'reference failed');
  let diff = 0;
  for (let i = 0; i < ref.image.data.length; i += 1) if (ref.image.data[i] !== first.result.image.data[i]) diff += 1;
  await LT.releaseSuperResolutionSession();
  LT.resetSuperResolutionForTests();
  assert(diff === 0, `${diff} bytes differ`);
  return `${ref.image.data.length} bytes identical`;
});
await check('source frame is never mutated or detached', async () => {
  const frame = photoLike(40, 30, 5);
  const before = new Uint8ClampedArray(frame.data);
  const r = await engine.runMethod(frame, 'ai-upscale-x4');
  okX4(r, 40, 30);
  assert(frame.data.byteLength === before.byteLength, 'source buffer detached');
  assert(frame.data.every((v, i) => v === before[i]), 'source pixels changed');
  assert(r.image !== frame && r.image.data.buffer !== frame.data.buffer, 'output shares the source buffer');
  return 'source intact';
});
await check('runPipeline (registry + pipeline) RGBA 300×120: 2 tiles, alpha exact, per-tile progress', async () => {
  const frame = photoLike(300, 120, 9, (x, y) => (x < 30 ? 0 : Math.min(255, (x + y * 2) & 255)));
  const events = [];
  const pending = LT.runPipeline(frame, [{ methodId: 'ai-upscale-x4' }], {
    registry: engine.registry,
    context: { onProgress: (e) => events.push(e) },
  });
  assert(typeof pending.then === 'function', 'runPipeline must return a Promise for async methods');
  const r = await pending;
  const m = okX4(r, 300, 120);
  assert(m.tileCount === 2 && m.alpha === 'bilinear', `${m.tileCount} tiles, alpha ${m.alpha}`);
  const alphaRef = new Uint8ClampedArray(r.image.data.length);
  LT.srUpscaleAlphaInto(frame.data, 300, 120, alphaRef, 4);
  let alphaDiff = 0;
  for (let i = 3; i < alphaRef.length; i += 4) if (alphaRef[i] !== r.image.data[i]) alphaDiff += 1;
  assert(alphaDiff === 0, `alpha differs at ${alphaDiff} pixels`);
  const done = events.filter((e) => e.stage === 'tile-complete');
  assert(done.length === 2 && done[0].completedTiles === 1 && done[1].completedTiles === 2 && done[1].totalTiles === 2, JSON.stringify(done));
  assert(events.every((e) => e.methodId === 'ai-upscale-x4' && typeof e.requestId === 'string'), 'event identity');
  let last = -1;
  for (const e of events) {
    if (e.percent === undefined) continue;
    assert(e.percent >= last, 'percent went backwards');
    last = e.percent;
  }
  assert(events[events.length - 1].stage === 'complete' && last === 100, `last ${events[events.length - 1].stage} ${last}`);
  return events.map((e) => e.stage + (e.percent !== undefined ? `@${e.percent}` : '')).join(', ');
});
await check('pipeline AI Upscale → sharp continues after the worker step', async () => {
  const r = await engine.run(photoLike(32, 24, 4), [{ methodId: 'ai-upscale-x4' }, { methodId: 'sharp', params: { amount: 15 } }]);
  assert(r.ok && r.image.width === 128 && r.image.height === 96, JSON.stringify(r.errors));
  assert(r.meta.methodIds.join() === 'ai-upscale-x4,sharp', r.meta.methodIds.join());
  return '128×96, 2 steps';
});
await check('AI Upscale after another step is refused (must start from the source image)', async () => {
  const r = engine.run(photoLike(8, 8), [{ methodId: 'sharp', params: { amount: 5 } }, { methodId: 'ai-upscale-x4' }]);
  const e = failedWith(r, 'INVALID_STEP');
  return e.message;
});

console.log('\nInvalid input and failures');
await check('oversize 1100×1000 → INPUT_TOO_LARGE without contacting the worker', async () => {
  const sent = client().getState().stats.requestsSent;
  const r = await engine.runMethod(LT.createFrameFromBuffer(1100, 1000, new Uint8ClampedArray(1100 * 1000 * 4)), 'ai-upscale-x4');
  failedWith(r, 'INPUT_TOO_LARGE');
  assert(client().getState().stats.requestsSent === sent, 'request was posted');
  return r.errors[0].message;
});
await check('invalid parameters → INVALID_PARAMS (synchronous, no worker call)', async () => {
  const r = engine.runMethod(photoLike(4, 4), 'ai-upscale-x4', { scale: 2 });
  failedWith(r, 'INVALID_PARAMS');
  return r.errors[0].message;
});
await check('malformed frame → INVALID_INPUT', async () => {
  const r = await engine.runMethod({ kind: 'buffer', width: 4, height: 4, data: new Uint8ClampedArray(7) }, 'ai-upscale-x4');
  failedWith(r, 'INVALID_INPUT');
  return r.errors[0].message;
});
await check('inference failure (tile budget exceeded) → SR_TIMEOUT with failedStage', async () => {
  const r = await engine.runMethod(photoLike(64, 64), 'ai-upscale-x4', {}, { superResolution: { inferenceTimeoutMs: 1 } });
  failedWith(r, 'SR_TIMEOUT');
  const m = r.meta.methodMeta['ai-upscale-x4'];
  assert(m.failedStage === 'inference' && r.steps[0].ok === false, JSON.stringify(m));
  return r.errors[0].message;
});
await check('worker initialization failure → WORKER_INIT_FAILED (cause MODEL_LOAD_FAILED)', async () => {
  const bad = LT.createEnhancementEngine({
    superResolution: { client: makeClient({ init: Object.assign({}, INIT, { modelUrl: pathToFileURL(path.join(root, 'vendor', 'models', 'none.onnx')).href }) }) },
  });
  const r = await bad.runMethod(photoLike(8, 8), 'ai-upscale-x4');
  failedWith(r, 'WORKER_INIT_FAILED');
  assert(r.meta.methodMeta['ai-upscale-x4'].causeCode === 'MODEL_LOAD_FAILED', JSON.stringify(r.meta.methodMeta));
  return r.errors[0].message.slice(0, 90);
});

console.log('\nCancellation, stale results and concurrency');
await check('AbortSignal after the first tile → CANCELLED, no image, worker and model kept', async () => {
  const ac = new AbortController();
  const t0 = performance.now();
  let abortAt = 0;
  const r = await engine.runMethod(photoLike(384, 128, 2), 'ai-upscale-x4', {}, {
    signal: ac.signal,
    onProgress: (e) => {
      if (e.stage === 'tile-complete' && !abortAt) {
        abortAt = performance.now();
        ac.abort();
      }
    },
  });
  const latency = performance.now() - abortAt;
  failedWith(r, 'CANCELLED');
  const deadline = Date.now() + 30000;
  while (client().getState().drainingRequestId && Date.now() < deadline) await new Promise((res) => setTimeout(res, 20));
  const st = client().getState().stats;
  assert(st.workersTerminated === 0 && st.cooperativeCancels === 1, JSON.stringify(st));
  const after = await engine.runMethod(photoLike(16, 16), 'ai-upscale-x4');
  assert(okX4(after, 16, 16).worker.sessionLoads === 1, 'model reloaded');
  return `resolved ${latency.toFixed(1)}ms after abort (run ${Math.round(abortAt - t0)}ms), same worker reused`;
});
await check('runUiEnhancementAsync: a newer request supersedes the older one', async () => {
  const older = engine.runUiEnhancementAsync({ frame: photoLike(256, 256, 6), methodId: 'ai-upscale-x4' });
  await new Promise((r) => setTimeout(r, 300));
  const newer = engine.runUiEnhancementAsync({ frame: photoLike(20, 16, 1), methodId: 'ai-upscale-x4' });
  const [a, b] = await Promise.all([older, newer]);
  failedWith(a, 'SUPERSEDED');
  okX4(b, 20, 16);
  assert(b.meta.displayName === 'AI Upscale ×4' && b.meta.uiMethod === 'ai-upscale-x4', JSON.stringify(b.meta));
  return `older → SUPERSEDED, newer → ${b.image.width}×${b.image.height}`;
});
await check('concurrent requests share one worker and one model session', async () => {
  const before = client();
  const [a, b, c] = await Promise.all([
    engine.runMethod(photoLike(24, 24, 1), 'ai-upscale-x4'),
    engine.runMethod(photoLike(30, 20, 2), 'ai-upscale-x4'),
    engine.runMethod(photoLike(16, 40, 3), 'ai-upscale-x4'),
  ]);
  okX4(a, 24, 24);
  okX4(b, 30, 20);
  const mc = okX4(c, 16, 40);
  assert(client() === before && created.length === 1, `clients ${created.length}`);
  assert(mc.worker.sessionLoads === 1, `sessionLoads ${mc.worker.sessionLoads}`);
  return `3 results, clients ${created.length}, workers created ${before.getState().stats.workersCreated}, sessionLoads 1`;
});
await check('releaseSuperResolution terminates the worker; next request recreates it', async () => {
  engine.releaseSuperResolution();
  const deadline = Date.now() + 5000;
  while (liveWorkers.size && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  const aliveAfterRelease = [...liveWorkers].length;
  const r = await engine.runMethod(photoLike(12, 12), 'ai-upscale-x4');
  okX4(r, 12, 12);
  assert(created.length === 2 && created[0].getState().disposed, `clients ${created.length}`);
  return `workers alive after release: ${aliveAfterRelease}; new client created on demand`;
});

console.log('\nRegression');
await check('existing synchronous methods are unaffected', async () => {
  const frame = photoLike(16, 16);
  const r = engine.runMethod(frame, 'sharp', { amount: 30 });
  assert(typeof r.then === 'undefined' && r.ok && r.image.width === 16, 'sharp');
  const bad = engine.runMethod(frame, 'unknown-method');
  assert(bad.ok === false && bad.errors[0].code === 'UNKNOWN_METHOD', 'unknown');
  for (const id of ['auto', 'balanced']) {
    assert(LT.planUiEnhancementSteps(id, {}, { brightness: 50 })[0].methodId === 'basic-adjust', id);
  }
  return 'sharp sync, UNKNOWN_METHOD, Auto/Balanced plans unchanged';
});

engine.releaseSuperResolution();
for (const c of clients) c.dispose();
await check('all worker threads have exited', async () => {
  const end = Date.now() + 5000;
  while (liveWorkers.size && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  assert(liveWorkers.size === 0, `${liveWorkers.size} worker(s) still alive`);
  return 'no live workers';
});

console.log('\n----------------------------------------');
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
