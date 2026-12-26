/**
 * LumaTrace Stage 4.2C — Real-ESRGAN ×4 worker verification (Node worker_threads, real model).
 * Exercises the same worker host and main-thread client that the browser uses, over a real
 * thread boundary with transferable buffers. Runs in a child process under a hard limit.
 *
 * Usage: node scripts/verify-super-resolution-worker.mjs
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import { Worker } from 'worker_threads';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HARD_LIMIT_MS = 360000;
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

let passed = 0;
let failed = 0;
const memory = {};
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
  if (!cond) throw new Error(message);
}

function mem(label) {
  const m = process.memoryUsage();
  const mb = (n) => Math.round((n / 1048576) * 10) / 10;
  memory[label] = { rssMB: mb(m.rss), heapUsedMB: mb(m.heapUsed), arrayBuffersMB: mb(m.arrayBuffers) };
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

function makeFrame(w, h, fill) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const px = fill(x, y);
      data[p] = px[0];
      data[p + 1] = px[1];
      data[p + 2] = px[2];
      data[p + 3] = px.length > 3 ? px[3] : 255;
    }
  }
  return frames.createFrameFromBuffer(w, h, data);
}

const natural = (w, h) => (x, y) => [
  Math.round((255 * x) / Math.max(1, w - 1)),
  Math.round((255 * y) / Math.max(1, h - 1)),
  ((x >> 2) + (y >> 2)) & 1 ? 220 : 35,
];

function nodeWorkerFactory(faultsFor) {
  let count = 0;
  return (handlers) => {
    count += 1;
    const workerData = typeof faultsFor === 'function' ? faultsFor(count) : faultsFor || {};
    const w = new Worker(ENTRY_URL, { workerData });
    liveWorkers.add(w);
    w.on('message', handlers.onMessage);
    w.on('error', handlers.onError);
    w.on('exit', (code) => {
      liveWorkers.delete(w);
      handlers.onExit(code);
    });
    return {
      postMessage: (m, t) => w.postMessage(m, t),
      terminate: () => {
        w.terminate();
      },
    };
  };
}

async function waitIdle(c, ms = 20000) {
  const end = Date.now() + ms;
  while (c.getState().drainingRequestId && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  assert(!c.getState().drainingRequestId, 'client still draining a cancelled request');
}

function newClient(extra) {
  const c = CLIENT.createSuperResolutionWorkerClient(
    Object.assign({ createWorker: nodeWorkerFactory(), init: INIT, initTimeoutMs: 60000, requestTimeoutMs: 120000 }, extra)
  );
  clients.push(c);
  return c;
}

function assertX4(result, w, h) {
  if (!result || !result.ok) {
    const e = result && result.errors && result.errors[0];
    throw new Error(e ? `${e.code}: ${e.message}` : 'no result');
  }
  const img = result.image;
  assert(img.kind === 'buffer' && img.data instanceof Uint8ClampedArray, 'output must be a buffer ImageFrame');
  assert(img.width === w * 4 && img.height === h * 4, `output ${img.width}x${img.height}, expected ${w * 4}x${h * 4}`);
  assert(img.data.length === w * h * 16 * 4, 'RGBA length');
  assert(result.meta.original.width === w && result.meta.output.width === w * 4, 'meta dims');
  assert(result.meta.executionProvider === 'wasm' && result.meta.modelId === 'realesr-general-x4v3', 'meta provider/model');
}

// ------------------------------------------------------------------ protocol (in-process host)
function fakeLumaTrace(overrides) {
  const calls = { upscale: 0 };
  const LT = Object.assign(
    {
      SR_MODEL: { id: 'fake' },
      ORT_RUNTIME: { version: 'fake' },
      ensureOrtRuntime: async () => ({}),
      ensureSuperResolutionSession: async () => ({}),
      getSuperResolutionState: () => ({ sessionInfo: { sha256: 'x', executionProviders: ['wasm'] } }),
      createFrameFromBuffer: frames.createFrameFromBuffer,
      upscaleImageFrameX4Tiled: async (frame) => {
        calls.upscale += 1;
        return { ok: true, image: frames.createFrameFromBuffer(frame.width * 4, frame.height * 4, new Uint8ClampedArray(frame.width * frame.height * 64)), steps: [], errors: [], meta: {} };
      },
    },
    overrides || {}
  );
  return { LT, calls };
}

function hostHarness(overrides, policy) {
  const sent = [];
  const fake = fakeLumaTrace(overrides);
  const host = HOST.createSuperResolutionWorkerHost(Object.assign({ post: (m, t) => sent.push({ m, t }), lumaTrace: fake.LT }, policy || {}));
  const waitFor = async (pred, ms = 2000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const hit = sent.find((s) => pred(s.m));
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('Timed out waiting for host message');
  };
  return { host, sent, waitFor, calls: fake.calls };
}

const buf = (w, h) => new ArrayBuffer(w * h * 4);

console.log('LumaTrace Stage 4.2C — Super-Resolution worker verification\n');
mem('start');

console.log('Protocol validation (in-process host, fake runtime)');
{
  const bad = [
    ['non-object message', 42, 'INVALID_MESSAGE'],
    ['unknown type', { type: 'RUN', requestId: 'a1' }, 'INVALID_MESSAGE'],
    ['outgoing type sent to worker', { type: 'SUCCESS', requestId: 'a2' }, 'INVALID_MESSAGE'],
    ['missing requestId', { type: 'INIT' }, 'INVALID_MESSAGE'],
    ['malformed requestId', { type: 'INIT', requestId: 'bad id!' }, 'INVALID_MESSAGE'],
    ['unknown INIT field', { type: 'INIT', requestId: 'a3', config: {}, extra: 1 }, 'INVALID_MESSAGE'],
    ['unknown INIT config key', { type: 'INIT', requestId: 'a4', config: { expectedSha256: 'x' } }, 'INVALID_MESSAGE'],
    ['CDN model URL', { type: 'INIT', requestId: 'a5', config: { modelUrl: 'https://cdn.jsdelivr.net/x.onnx' } }, 'INVALID_CONFIG'],
    ['protocol-relative runtime URL', { type: 'INIT', requestId: 'a6', config: { ortModuleUrl: '//cdn.example/ort.mjs' } }, 'INVALID_CONFIG'],
    ['file: URL in browser policy', { type: 'INIT', requestId: 'a7', config: { modelUrl: 'file:///C:/x.onnx' } }, 'INVALID_CONFIG'],
    ['non-ArrayBuffer pixels', { type: 'UPSCALE', requestId: 'a8', frame: { width: 2, height: 2, buffer: new Uint8Array(16) } }, 'INVALID_INPUT'],
    ['RGBA length mismatch', { type: 'UPSCALE', requestId: 'a9', frame: { width: 2, height: 2, buffer: buf(2, 1) } }, 'INVALID_INPUT'],
    ['fractional width', { type: 'UPSCALE', requestId: 'b1', frame: { width: 1.5, height: 2, buffer: buf(1, 2) } }, 'INVALID_INPUT'],
    ['side above 2048px', { type: 'UPSCALE', requestId: 'b2', frame: { width: 2049, height: 1, buffer: buf(2049, 1) } }, 'INPUT_TOO_LARGE'],
    ['more than 1 MP', { type: 'UPSCALE', requestId: 'b5', frame: { width: 1025, height: 1024, buffer: buf(1025, 1024) } }, 'INPUT_TOO_LARGE'],
    ['tileSize out of range', { type: 'UPSCALE', requestId: 'b6', frame: { width: 1, height: 1, buffer: buf(1, 1) }, options: { tileSize: 512 } }, 'INVALID_MESSAGE'],
    ['fractional tileSize', { type: 'UPSCALE', requestId: 'b7', frame: { width: 1, height: 1, buffer: buf(1, 1) }, options: { tileSize: 100.5 } }, 'INVALID_MESSAGE'],
    ['negative tileOverlap', { type: 'UPSCALE', requestId: 'b8', frame: { width: 1, height: 1, buffer: buf(1, 1) }, options: { tileOverlap: -8 } }, 'INVALID_MESSAGE'],
    ['unknown UPSCALE option', { type: 'UPSCALE', requestId: 'b3', frame: { width: 1, height: 1, buffer: buf(1, 1) }, options: { tile: 256 } }, 'INVALID_MESSAGE'],
    ['negative timeout', { type: 'UPSCALE', requestId: 'b4', frame: { width: 1, height: 1, buffer: buf(1, 1) }, options: { timeoutMs: -1 } }, 'INVALID_MESSAGE'],
  ];
  for (const [label, msg, code] of bad) {
    await check(`rejects ${label}`, () => {
      const h = hostHarness(null, { origin: 'http://127.0.0.1:4173' });
      h.host.handleMessage(msg);
      const reply = h.sent[0] && h.sent[0].m;
      assert(reply && reply.type === 'ERROR' && reply.error.code === code, `reply ${JSON.stringify(reply)}`);
      return `${code}: ${reply.error.message}`;
    });
  }
  await check('accepts same-origin and root-relative asset URLs', async () => {
    const h = hostHarness(null, { origin: 'http://127.0.0.1:4173' });
    h.host.handleMessage({ type: 'INIT', requestId: 'c1', config: { modelUrl: 'http://127.0.0.1:4173/vendor/m.onnx', ortModuleUrl: '/vendor/onnxruntime/ort.wasm.min.mjs' } });
    const r = await h.waitFor((m) => m.requestId === 'c1' && m.type !== 'PROGRESS');
    assert(r.m.type === 'SUCCESS', JSON.stringify(r.m));
    return 'INIT SUCCESS';
  });
  await check('duplicate request id is refused', async () => {
    const h = hostHarness();
    h.host.handleMessage({ type: 'INIT', requestId: 'd1' });
    h.host.handleMessage({ type: 'INIT', requestId: 'd1' });
    const r = await h.waitFor((m) => m.error && m.error.code === 'DUPLICATE_REQUEST_ID');
    return r.m.error.message;
  });
  await check('UPSCALE before INIT is refused', async () => {
    const h = hostHarness();
    h.host.handleMessage({ type: 'UPSCALE', requestId: 'e1', frame: { width: 1, height: 1, buffer: buf(1, 1) } });
    const r = await h.waitFor((m) => m.requestId === 'e1' && m.type === 'ERROR');
    assert(r.m.error.code === 'NOT_INITIALIZED', r.m.error.code);
    return r.m.error.code;
  });
  await check('cooperative CANCEL drops a request waiting for model init', async () => {
    const h = hostHarness({ ensureSuperResolutionSession: () => new Promise((r) => setTimeout(r, 150)) });
    h.host.handleMessage({ type: 'INIT', requestId: 'f1' });
    h.host.handleMessage({ type: 'UPSCALE', requestId: 'f2', frame: { width: 2, height: 2, buffer: buf(2, 2) } });
    h.host.handleMessage({ type: 'CANCEL', requestId: 'f2' });
    const r = await h.waitFor((m) => m.requestId === 'f2' && m.type === 'ERROR');
    assert(r.m.error.code === 'CANCELLED' && h.calls.upscale === 0, `${r.m.error.code}, upscale calls ${h.calls.upscale}`);
    return r.m.error.message;
  });
  await check('unexpected adapter exception → ERROR INTERNAL_ERROR', async () => {
    const h = hostHarness({ upscaleImageFrameX4Tiled: async () => { throw new Error('boom'); } });
    h.host.handleMessage({ type: 'INIT', requestId: 'g1' });
    h.host.handleMessage({ type: 'UPSCALE', requestId: 'g2', frame: { width: 1, height: 1, buffer: buf(1, 1) } });
    const r = await h.waitFor((m) => m.requestId === 'g2' && m.type === 'ERROR');
    assert(r.m.error.code === 'INTERNAL_ERROR', r.m.error.code);
    return r.m.error.message;
  });
  await check('SUCCESS transfers the output buffer and keeps no reference', async () => {
    const h = hostHarness();
    h.host.handleMessage({ type: 'INIT', requestId: 'h1' });
    h.host.handleMessage({ type: 'UPSCALE', requestId: 'h2', frame: { width: 2, height: 3, buffer: buf(2, 3) } });
    const r = await h.waitFor((m) => m.requestId === 'h2' && m.type === 'SUCCESS');
    assert(r.t.length === 1 && r.t[0] === r.m.result.image.buffer, 'output buffer not in transfer list');
    assert(r.m.result.image.width === 8 && r.m.result.image.height === 12, 'dims');
    return `transfer list: 1 ArrayBuffer (${r.t[0].byteLength} bytes)`;
  });
}

// ------------------------------------------------------------------ real worker thread + model
console.log('\nWorker initialization and model reuse (worker_threads, real model)');
const client = newClient();
const progressStages = [];
await check('INIT loads ONNX Runtime and verified model inside the worker', async () => {
  const info = await client.initialize();
  assert(info.sha256 === ORT.SR_MODEL.sha256, `sha256 ${info.sha256}`);
  assert(info.ortVersion === '1.31.1' && info.executionProviders[0] === 'wasm', JSON.stringify(info));
  assert(info.inputNames[0] === 'input' && info.outputNames[0] === 'output', 'io names');
  return `session ${Math.round(info.sessionCreateMs)}ms, sha256 ${info.sha256.slice(0, 12)}…, wasm`;
});
mem('afterInit');
await check('second initialize() reuses the worker and session', async () => {
  const first = client.getState().lastInitInfo;
  const info = await client.initialize();
  const st = client.getState();
  assert(st.stats.workersCreated === 1 && st.initialized && info === first, JSON.stringify(st.stats));
  return `workersCreated ${st.stats.workersCreated}, same init result, no second INIT sent`;
});

console.log('\nReal inference through the worker');
let workerRgb = null;
await check('RGB 32×24 → 128×96 with PROGRESS stages', async () => {
  const frame = makeFrame(32, 24, natural(32, 24));
  const task = client.upscale(frame, { onProgress: (p) => progressStages.push(p.stage) });
  assert(/^sr-[a-z0-9]+-upscale-\d+$/.test(task.requestId), `requestId ${task.requestId}`);
  workerRgb = await task.promise;
  assertX4(workerRgb, 32, 24);
  assert(progressStages.join() === 'initialize,tiling,inference,tile-complete', `stages ${progressStages}`);
  assert(workerRgb.meta.tiling.totalTiles === 1, `tiles ${workerRgb.meta.tiling.totalTiles}`);
  assert(workerRgb.meta.worker.sessionLoads === 1, `sessionLoads ${workerRgb.meta.worker.sessionLoads}`);
  return `inference ${Math.round(workerRgb.meta.timings.inferenceMs)}ms, stages ${progressStages.join('→')}`;
});
await check('worker output is byte-identical to the in-process adapter', async () => {
  const frame = makeFrame(32, 24, natural(32, 24));
  const local = await SRA.upscaleImageFrameX4(frame, {
    session: { runtime: { moduleUrl: INIT.ortModuleUrl, wasmPaths: INIT.wasmPaths, numThreads: 1 }, modelBytes: new Uint8Array(fs.readFileSync(MODEL_PATH)) },
  });
  assertX4(local, 32, 24);
  let diff = 0;
  for (let i = 0; i < local.image.data.length; i += 1) if (local.image.data[i] !== workerRgb.image.data[i]) diff += 1;
  await ORT.releaseSuperResolutionSession();
  ORT.resetSuperResolutionForTests();
  assert(diff === 0, `${diff} differing bytes`);
  return `${local.image.data.length} bytes identical`;
});
await check('RGBA alpha preserved across the worker boundary', async () => {
  const frame = makeFrame(20, 12, (x, y) => [...natural(20, 12)(x, y), x < 5 ? 0 : Math.min(255, x * 13 + y * 3)]);
  const r = await client.upscale(frame).promise;
  assertX4(r, 20, 12);
  const ref = new Uint8ClampedArray(r.image.data.length);
  SRA.srUpscaleAlphaInto(frame.data, 20, 12, ref, 4);
  let diff = 0;
  for (let i = 3; i < ref.length; i += 4) if (ref[i] !== r.image.data[i]) diff += 1;
  assert(diff === 0 && r.meta.alpha === 'bilinear', `alpha diff ${diff}`);
  return 'alpha matches bilinear reference';
});
for (const [w, h] of [[17, 23], [40, 8], [1, 1]]) {
  await check(`${w}×${h} → exactly ${w * 4}×${h * 4}`, async () => {
    const r = await client.upscale(makeFrame(w, h, natural(w, h))).promise;
    assertX4(r, w, h);
  });
}
await check('source frame untouched by default; transferInput detaches it (zero-copy)', async () => {
  const frame = makeFrame(12, 10, natural(12, 10));
  const before = new Uint8ClampedArray(frame.data);
  const r = await client.upscale(frame).promise;
  assertX4(r, 12, 10);
  assert(frame.data.byteLength === before.byteLength && frame.data.every((v, i) => v === before[i]), 'source changed');
  const moved = makeFrame(12, 10, natural(12, 10));
  const r2 = await client.upscale(moved, { transferInput: true }).promise;
  assertX4(r2, 12, 10);
  assert(moved.data.byteLength === 0, 'transferInput should detach the caller buffer');
  return 'copy by default; transfer on request';
});

console.log('\nInvalid input and inference errors');
await check('client rejects malformed frames before posting', async () => {
  const st = client.getState().stats.requestsSent;
  await rejectsWith(client.upscale({ kind: 'buffer', width: 4, height: 4, data: new Uint8ClampedArray(5) }).promise, 'INVALID_INPUT');
  await rejectsWith(client.upscale(null).promise, 'INVALID_INPUT');
  assert(client.getState().stats.requestsSent === st, 'invalid frame was posted');
  return 'INVALID_INPUT, nothing posted';
});
await check('1100×1000 refused by worker validation (rejects INPUT_TOO_LARGE)', async () => {
  const e = await rejectsWith(client.upscale(frames.createFrameFromBuffer(1100, 1000, new Uint8ClampedArray(1100 * 1000 * 4))).promise, 'INPUT_TOO_LARGE');
  return e.message;
});
await check('300×300 refused by a lowered maxInputPixels (resolves ok=false INPUT_TOO_LARGE)', async () => {
  const r = await client.upscale(frames.createFrameFromBuffer(300, 300, new Uint8ClampedArray(300 * 300 * 4)), { maxInputPixels: 10000 }).promise;
  assert(r.ok === false && r.errors[0].code === 'INPUT_TOO_LARGE', JSON.stringify(r.errors));
  return r.errors[0].message;
});
await check('inference-stage failure (budget exceeded) resolves ok=false SR_TIMEOUT', async () => {
  const r = await client.upscale(makeFrame(64, 64, natural(64, 64)), { inferenceTimeoutMs: 1 }).promise;
  assert(r.ok === false && r.errors[0].code === 'SR_TIMEOUT' && r.meta.failedStage === 'inference', JSON.stringify(r.errors));
  return r.errors[0].message;
});
await check('worker survived invalid input and errors; model loaded once', async () => {
  const r = await client.upscale(makeFrame(8, 8, natural(8, 8))).promise;
  assertX4(r, 8, 8);
  const st = client.getState().stats;
  assert(st.workersCreated === 1 && st.workersTerminated === 0, JSON.stringify(st));
  assert(r.meta.worker.sessionLoads === 1, `sessionLoads ${r.meta.worker.sessionLoads}`);
  return `workersCreated 1, sessionLoads 1, processed ${r.meta.worker.requestsProcessed}`;
});

console.log('\nCancellation, timeouts and recreation');
await check('hard cancel during 256×256 inference terminates the worker immediately', async () => {
  let cancelAt = 0;
  let lateProgress = 0;
  let cancelled = false;
  const task = client.upscale(makeFrame(256, 256, natural(256, 256)), {
    onProgress: (p) => {
      if (cancelled) lateProgress += 1;
      if (p.stage === 'inference' && !cancelled) {
        setTimeout(() => {
          cancelAt = performance.now();
          cancelled = true;
          task.cancel({ hard: true });
        }, 300);
      }
    },
  });
  const err = await rejectsWith(task.promise, 'CANCELLED');
  const latency = performance.now() - cancelAt;
  await new Promise((r) => setTimeout(r, 200));
  const st = client.getState();
  assert(st.stats.workersTerminated === 1 && !st.workerAlive, JSON.stringify(st.stats));
  assert(lateProgress === 0, `progress after cancel: ${lateProgress}`);
  assert(latency < 100, `rejection latency ${latency}ms`);
  return `rejected ${latency.toFixed(1)}ms after cancel (inference needs ~9s): ${err.message}`;
});
await check('next request recreates the worker and reloads the model', async () => {
  const r = await client.upscale(makeFrame(16, 16, natural(16, 16))).promise;
  assertX4(r, 16, 16);
  const st = client.getState().stats;
  assert(st.workersCreated === 2 && r.meta.worker.sessionLoads === 1 && r.meta.worker.requestsProcessed === 1, JSON.stringify({ st, w: r.meta.worker }));
  return `workersCreated ${st.workersCreated}, new worker sessionLoads ${r.meta.worker.sessionLoads}`;
});
await check('cancelling a queued request does not disturb the running one', async () => {
  const before = client.getState().stats;
  const a = client.upscale(makeFrame(64, 64, natural(64, 64)));
  const b = client.upscale(makeFrame(32, 32, natural(32, 32)));
  assert(b.cancel() === true, 'cancel returned false');
  await rejectsWith(b.promise, 'CANCELLED');
  assertX4(await a.promise, 64, 64);
  const after = client.getState().stats;
  assert(after.workersTerminated === before.workersTerminated, 'worker was terminated');
  return 'queued request rejected, running request completed';
});
await check('AbortSignal cancels a running request', async () => {
  const ac = new AbortController();
  const task = client.upscale(makeFrame(128, 128, natural(128, 128)), {
    signal: ac.signal,
    onProgress: (p) => p.stage === 'inference' && setTimeout(() => ac.abort(), 100),
  });
  await rejectsWith(task.promise, 'CANCELLED');
  assert(client.cancel(task.requestId) === false, 'already-finished request reported as cancellable');
  await waitIdle(client);
  return 'aborted';
});
await check('request timeout terminates a busy worker (WORKER_TIMEOUT)', async () => {
  const t0 = performance.now();
  await rejectsWith(client.upscale(makeFrame(128, 128, natural(128, 128)), { timeoutMs: 1500 }).promise, 'WORKER_TIMEOUT');
  const elapsed = performance.now() - t0;
  assert(elapsed < 2500, `timeout took ${elapsed}ms`);
  const r = await client.upscale(makeFrame(8, 8, natural(8, 8))).promise;
  assertX4(r, 8, 8);
  return `rejected after ${Math.round(elapsed)}ms (includes worker re-init), recovered`;
});

console.log('\nInitialization failures and unexpected termination');
await check('runtime initialization error (missing ORT module)', async () => {
  const c = newClient({ init: Object.assign({}, INIT, { ortModuleUrl: pathToFileURL(path.join(ORT_DIR, 'missing.mjs')).href }) });
  const pending = c.upscale(makeFrame(4, 4, natural(4, 4))).promise;
  const e = await rejectsWith(c.initialize(), 'WORKER_INIT_FAILED');
  await rejectsWith(pending, 'WORKER_INIT_FAILED');
  assert(e.causeCode === 'RUNTIME_INIT_FAILED', `causeCode ${e.causeCode}`);
  assert(!c.getState().workerAlive, 'worker should be terminated');
  c.dispose();
  return `${e.causeCode}; pending request rejected`;
});
await check('model loading error (missing model file)', async () => {
  const c = newClient({ init: Object.assign({}, INIT, { modelUrl: pathToFileURL(path.join(root, 'vendor', 'models', 'none.onnx')).href }) });
  const e = await rejectsWith(c.initialize(), 'WORKER_INIT_FAILED');
  assert(e.causeCode === 'MODEL_LOAD_FAILED', `causeCode ${e.causeCode}`);
  c.dispose();
  return e.message.split('\n')[0].slice(0, 110);
});
const tamperedPath = path.join(os.tmpdir(), `lumatrace-tampered-${process.pid}.onnx`);
await check('model loading error (tampered model fails SHA-256)', async () => {
  const bytes = fs.readFileSync(MODEL_PATH);
  bytes[1234] ^= 0xff;
  fs.writeFileSync(tamperedPath, bytes);
  const c = newClient({ init: Object.assign({}, INIT, { modelUrl: pathToFileURL(tamperedPath).href }) });
  try {
    const e = await rejectsWith(c.initialize(), 'WORKER_INIT_FAILED');
    assert(e.causeCode === 'SR_MODEL_HASH_MISMATCH', `causeCode ${e.causeCode}`);
    return e.causeCode;
  } finally {
    c.dispose();
    fs.rmSync(tamperedPath, { force: true });
  }
});
await check('CDN asset URL refused by the worker', async () => {
  const c = newClient({ init: Object.assign({}, INIT, { modelUrl: 'https://cdn.jsdelivr.net/npm/x/model.onnx' }) });
  const e = await rejectsWith(c.initialize(), 'WORKER_INIT_FAILED');
  assert(e.causeCode === 'INVALID_CONFIG', `causeCode ${e.causeCode}`);
  c.dispose();
  return e.causeCode;
});
await check('initialization timeout terminates the worker', async () => {
  const c = newClient({ createWorker: nodeWorkerFactory({ hangModelFetch: true }), initTimeoutMs: 800 });
  const e = await rejectsWith(c.initialize(), 'WORKER_INIT_FAILED');
  assert(/timed out/.test(e.message) && !c.getState().workerAlive, e.message);
  c.dispose();
  return e.message;
});
await check('worker startup failure is reported (WORKER_CRASHED)', async () => {
  const c = newClient({ createWorker: nodeWorkerFactory({ throwOnStartup: true }) });
  const e = await rejectsWith(c.initialize(), 'WORKER_CRASHED');
  c.dispose();
  return e.message.slice(0, 100);
});
await check('unexpected worker exit mid-request rejects and next request recovers', async () => {
  const c = newClient({ createWorker: nodeWorkerFactory((n) => (n === 1 ? { crashOnUpscale: true } : {})) });
  const e = await rejectsWith(c.upscale(makeFrame(8, 8, natural(8, 8))).promise, 'WORKER_EXITED');
  const r = await c.upscale(makeFrame(8, 8, natural(8, 8))).promise;
  assertX4(r, 8, 8);
  assert(c.getState().stats.workersCreated === 2, 'worker not recreated');
  c.dispose();
  return `${e.message}; recovered on worker #2`;
});

console.log('\nRepeated requests and memory');
await check('16 repeated 64×64 requests: one session, bounded memory, nothing retained', async () => {
  const created = client.getState().stats.workersCreated;
  await client.upscale(makeFrame(64, 64, natural(64, 64))).promise;
  if (global.gc) global.gc();
  const rss0 = process.memoryUsage().rss;
  let last = null;
  const times = [];
  for (let i = 0; i < 16; i += 1) {
    last = await client.upscale(makeFrame(64, 64, natural(64, 64))).promise;
    assertX4(last, 64, 64);
    times.push(last.meta.timings.inferenceMs);
  }
  const growth = (process.memoryUsage().rss - rss0) / 1048576;
  const st = client.getState();
  assert(st.stats.workersCreated === created, 'worker recreated during repeated requests');
  assert(last.meta.worker.sessionLoads === 1, `sessionLoads ${last.meta.worker.sessionLoads}`);
  assert(st.queued === 0 && st.activeRequestId === null, 'client retained requests');
  assert(growth < 64, `rss grew ${growth.toFixed(1)} MB`);
  mem('afterRepeated');
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  return `rss change ${growth.toFixed(1)} MB, avg inference ${Math.round(avg)}ms`;
});
await check('256×256 timing through the worker', async () => {
  const r = await client.upscale(makeFrame(256, 256, natural(256, 256))).promise;
  assertX4(r, 256, 256);
  mem('after256');
  return `total ${Math.round(r.meta.durationMs)}ms, inference ${Math.round(r.meta.timings.inferenceMs)}ms`;
});
await check('dispose rejects pending work and refuses new requests', async () => {
  const p = client.upscale(makeFrame(64, 64, natural(64, 64))).promise;
  client.dispose();
  await rejectsWith(p, 'CLIENT_DISPOSED');
  await rejectsWith(client.upscale(makeFrame(2, 2, natural(2, 2))).promise, 'CLIENT_DISPOSED');
  return 'CLIENT_DISPOSED';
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
  console.log(`  ${label.padEnd(14)} rss ${m.rssMB}  heap ${m.heapUsedMB}  arrayBuffers ${m.arrayBuffersMB}`);
}
console.log('\n----------------------------------------');
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
