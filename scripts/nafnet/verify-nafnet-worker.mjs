/**
 * Stage 5.2D — NAFNet deblur worker verification (Node worker_threads).
 * Usage: node scripts/nafnet/verify-nafnet-worker.mjs
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import { Worker } from 'worker_threads';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HARD_LIMIT_MS = 600000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

if (!process.env.LUMATRACE_NAFNET_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_NAFNET_CHILD: '1' },
  });
  if (result.error && result.error.code === 'ETIMEDOUT') {
    console.error(`\n✗ Worker verification killed after ${HARD_LIMIT_MS}ms.`);
    process.exit(1);
  }
  process.exit(result.status === null ? 1 : result.status);
}

const require = createRequire(import.meta.url);
const frames = require(path.join(root, 'core', 'image-frame.js'));
require(path.join(root, 'core', 'result.js'));
require(path.join(root, 'core', 'quality', 'nafnet-quality-gates.js'));
require(path.join(root, 'core', 'adapters', 'nafnet-deblur-adapter.js'));
require(path.join(root, 'core', 'workers', 'nafnet-worker-core.js'));
const CLIENT = require(path.join(root, 'core', 'workers', 'nafnet-deblur-client.js'));
const HOST = require(path.join(root, 'core', 'workers', 'nafnet-worker-core.js'));

const ENTRY_URL = pathToFileURL(path.join(root, 'scripts', 'nafnet', 'node-nafnet-worker.mjs'));
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const MODEL_PATH = path.join(root, 'vendor', 'models', 'nafnet-gopro-w32', 'nafnet-gopro-w32.onnx');
const QUALITY = path.join(root, 'docs', 'research', 'nafnet-quality');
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
  const t0 = performance.now();
  try {
    const detail = await fn();
    passed += 1;
    console.log(`  ✓ ${name} (${Math.round(performance.now() - t0)}ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name}\n      ${err.stack || err.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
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
  throw new Error(`Expected rejection with ${code}`);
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

function f32ToFrame(rel, w, h) {
  const buf = fs.readFileSync(path.join(QUALITY, rel));
  const f32 = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 3;
    rgba[i * 4] = Math.round(Math.min(1, Math.max(0, f32[p])) * 255);
    rgba[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, f32[p + 1])) * 255);
    rgba[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, f32[p + 2])) * 255);
    rgba[i * 4 + 3] = 255;
  }
  return frames.createFrameFromBuffer(w, h, rgba);
}

function nodeWorkerFactory(faultsFor) {
  let count = 0;
  return (handlers) => {
    count += 1;
    const workerData = typeof faultsFor === 'function' ? faultsFor(count) : faultsFor || {};
    const w = new Worker(ENTRY_URL, { workerData });
    liveWorkers.add(w);
    w.on('message', handlers.onMessage);
    w.on('error', (err) => handlers.onError(err));
    w.on('exit', (code) => {
      liveWorkers.delete(w);
      if (typeof handlers.onExit === 'function') handlers.onExit(code);
    });
    return {
      postMessage: (msg, transfer) => w.postMessage(msg, transfer || []),
      terminate: () => {
        w.terminate();
        liveWorkers.delete(w);
      },
    };
  };
}

function makeClient(extra) {
  const c = CLIENT.createNafnetDeblurWorkerClient(
    Object.assign(
      {
        createWorker: nodeWorkerFactory(),
        init: INIT,
        initTimeoutMs: 120000,
        requestTimeoutMs: 300000,
        createFrameFromBuffer: frames.createFrameFromBuffer,
      },
      extra || {}
    )
  );
  clients.push(c);
  return c;
}

console.log('LumaTrace Stage 5.2D — NAFNet worker verification\n');
mem('start');

console.log('Protocol validation');
await check('rejects CDN model URL', () => {
  try {
    HOST.validateNafnetWorkerMessage(
      {
        type: 'INIT',
        requestId: 't1',
        config: { modelUrl: 'https://cdn.example/model.onnx' },
      },
      { origin: 'http://127.0.0.1:1', allowFileUrls: false }
    );
    throw new Error('should throw');
  } catch (err) {
    assert(err.code === 'INVALID_CONFIG', err.code);
  }
});

await check('rejects invalid DEBLUR message', () => {
  try {
    HOST.validateNafnetWorkerMessage({ type: 'DEBLUR', requestId: 'x' }, { allowFileUrls: true });
    throw new Error('should throw');
  } catch (err) {
    assert(err.code === 'INVALID_INPUT' || err.code === 'INVALID_MESSAGE', err.code);
  }
});

console.log('\nWorker lifecycle');
const client = makeClient();

await check('INIT loads model', async () => {
  const info = await client.ensureReady();
  assert(info && info.sha256 === '4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936', 'sha');
  return `sessionCreateMs=${Math.round(info.sessionCreateMs || 0)}`;
});
mem('afterInit');

function softFill(x, y, w, h) {
  return [
    Math.round(90 + 40 * Math.sin(x / 9) + 20 * (y / Math.max(1, h - 1))),
    Math.round(110 + 35 * Math.cos(y / 11)),
    Math.round(130 - 25 * (x / Math.max(1, w - 1))),
    255,
  ];
}

await check('real DEBLUR 64×64 with progress', async () => {
  const frame = makeFrame(64, 64, (x, y) => softFill(x, y, 64, 64));
  const stages = [];
  const result = await client.deblur(frame, {
    onProgress: (p) => stages.push(p.stage),
  });
  assert(result.ok, JSON.stringify(result.errors));
  assert(result.image.width === 64, 'w');
  assert(stages.includes('inference') || stages.includes('preprocess'), 'progress');
  assert(result.meta.worker, 'worker meta');
  return `infer=${Math.round(result.meta.inferenceMs)}ms stages=${stages.join(',')}`;
});

await check('model reused across requests', async () => {
  const before = client.getStats().workersCreated;
  const frame = makeFrame(32, 32, (x, y) => softFill(x, y, 32, 32));
  await client.deblur(frame);
  await client.deblur(frame);
  assert(client.getStats().workersCreated === before, 'no new worker');
  assert(client.getStats().completed >= 2, 'completed');
});

await check('quality reject through worker (img0)', async () => {
  const frame = f32ToFrame('real_inputs/real_img0_as_is.f32', 256, 256);
  const result = await client.deblur(frame);
  assert(!result.ok, 'not ok');
  assert(result.image == null, 'no image');
  assert(result.errors[0].code === 'NAFNET_QUALITY_REJECTED', result.errors[0].code);
  return `clip%=${result.meta.clipping.clipPct.toFixed(1)}`;
});

await check('known-good motion through worker', async () => {
  const frame = f32ToFrame('blurred/realish_img104_shake.f32', 256, 256);
  const result = await client.deblur(frame);
  assert(result.ok, JSON.stringify(result.errors));
  return `infer=${Math.round(result.meta.inferenceMs)}ms`;
});

await check('hard cancel during inference terminates and recovers', async () => {
  const frame = makeFrame(128, 128, (x, y) => softFill(x, y, 128, 128));
  const p = client.deblur(frame);
  // Cancel shortly after start — WASM may already be running
  await new Promise((r) => setTimeout(r, 50));
  client.cancel();
  await rejectsWith(p, 'CANCELLED');
  const frame2 = makeFrame(32, 32, (x, y) => softFill(x, y, 32, 32));
  const result = await client.deblur(frame2);
  assert(result.ok, JSON.stringify(result.errors));
  assert(client.getStats().workersCreated >= 2, 'respawned');
  return `workersCreated=${client.getStats().workersCreated}`;
});

await check('crash recovery', async () => {
  const crashClient = makeClient({
    createWorker: nodeWorkerFactory((n) => (n === 1 ? { crashOnDeblur: true } : {})),
  });
  await crashClient.ensureReady();
  const frame = makeFrame(32, 32, (x, y) => softFill(x, y, 32, 32));
  await rejectsWith(crashClient.deblur(frame), 'WORKER_EXITED');
  // new client for clean recovery path
  const okClient = makeClient();
  const result = await okClient.deblur(frame);
  assert(result.ok, JSON.stringify(result.errors));
});

await check('init timeout', async () => {
  const c = makeClient({
    createWorker: nodeWorkerFactory({ hangModelFetch: true }),
    initTimeoutMs: 400,
  });
  await rejectsWith(c.ensureReady(), 'WORKER_INIT_FAILED');
});

await check('dispose cleans up', async () => {
  client.dispose();
  await rejectsWith(client.deblur(makeFrame(8, 8, () => [0, 0, 0, 255])), 'CLIENT_DISPOSED');
});

await check('all worker threads exited', async () => {
  for (const c of clients) {
    try {
      c.dispose();
    } catch (e) {
      /* ignore */
    }
  }
  await new Promise((r) => setTimeout(r, 100));
  assert(liveWorkers.size === 0, 'live=' + liveWorkers.size);
});

mem('end');
console.log('\nMemory (MB):', memory);
console.log(`\nWorker: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
