/**
 * LumaTrace Stage 4.2B — isolated Super-Resolution adapter verification (Node, WASM).
 * Mock-runtime failure paths plus real Real-ESRGAN general-x4v3 inference through
 * upscaleImageFrameX4. No browser, no UI, no network. Runs in a child process under a hard
 * wall-clock limit because synchronous WASM inference blocks in-process timers.
 *
 * Usage: node scripts/verify-super-resolution-adapter.mjs
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HARD_LIMIT_MS = 300000;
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

const MODEL_BYTES = new Uint8Array(
  fs.readFileSync(path.join(root, 'vendor', 'models', 'realesr-general-x4v3', 'realesr-general-x4v3.onnx'))
);
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');

let failed = 0;
let passed = 0;
const timingRows = [];
const memory = {};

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

function pixel(frame, x, y) {
  const p = (y * frame.width + x) * 4;
  return Array.from(frame.data.subarray(p, p + 4));
}

function expectFailure(result, code) {
  assert(result && result.ok === false, `Expected ok=false, got ${JSON.stringify(result && result.ok)}`);
  assert(result.image === null, 'Failed result must not carry an image');
  assert(result.errors[0].code === code, `Expected code ${code}, got ${result.errors[0].code}: ${result.errors[0].message}`);
  assert(result.steps[0] && result.steps[0].ok === false, 'Failed step record missing');
  return `${code}: ${result.errors[0].message}`;
}

// ---------------------------------------------------------------- mock runtime
function fakeRuntime(behaviour) {
  const counters = { inputDisposed: 0, outputDisposed: 0, runs: 0 };
  function Tensor(type, data, dims) {
    Object.assign(this, { type, data, dims });
  }
  Tensor.prototype.dispose = function () {
    counters.inputDisposed += 1;
  };
  const api = {
    env: { wasm: {} },
    Tensor,
    InferenceSession: {
      create: async () => ({
        inputNames: ['input'],
        outputNames: ['output'],
        inputMetadata: [{ name: 'input', isTensor: true, type: 'float32', shape: [1, 3, 'height', 'width'] }],
        outputMetadata: [{ name: 'output', isTensor: true, type: 'float32', shape: [1, 3, 'height_x4', 'width_x4'] }],
        run: async (feeds) => {
          counters.runs += 1;
          const [, c, h, w] = feeds.input.dims;
          return behaviour(feeds, c, h, w, counters);
        },
        release: async () => {},
      }),
    },
  };
  return { counters, runtime: { importer: async () => api, timeoutMs: 1000 } };
}

const fakeBytes = new Uint8Array([9, 8, 7, 6]);
const fakeHash = await ORT.srSha256Hex(fakeBytes);
function fakeSession(runtime) {
  return { runtime, modelBytes: fakeBytes, expectedSha256: fakeHash, timeoutMs: 2000 };
}
function fakeOutput(h, w, value, counters, overrides) {
  return {
    output: Object.assign(
      {
        type: 'float32',
        dims: [1, 3, h * 4, w * 4],
        data: new Float32Array(3 * h * 4 * w * 4).fill(value),
        dispose: () => {
          counters.outputDisposed += 1;
        },
      },
      overrides || {}
    ),
  };
}

console.log('LumaTrace Stage 4.2B — Super-Resolution adapter verification\n');
mem('start');

console.log('Invalid buffers and dimensions (no runtime initialization)');
ORT.resetSuperResolutionForTests();
const invalidCases = [
  ['null frame', null, 'INVALID_INPUT'],
  ['zero width', { kind: 'buffer', width: 0, height: 4, data: new Uint8ClampedArray(0) }, 'INVALID_INPUT'],
  ['fractional height', { kind: 'buffer', width: 4, height: 2.5, data: new Uint8ClampedArray(40) }, 'INVALID_INPUT'],
  ['unknown kind', { kind: 'pixels', width: 2, height: 2, data: new Uint8ClampedArray(16) }, 'INVALID_INPUT'],
  ['plain array data', { kind: 'buffer', width: 2, height: 2, data: new Array(16).fill(0) }, 'INVALID_INPUT'],
  ['short RGBA buffer', { kind: 'buffer', width: 4, height: 4, data: new Uint8ClampedArray(63) }, 'INVALID_INPUT'],
  ['RGB (3-channel) buffer', { kind: 'buffer', width: 4, height: 4, data: new Uint8ClampedArray(48) }, 'INVALID_INPUT'],
  ['side above 512px', { kind: 'buffer', width: 513, height: 2, data: new Uint8ClampedArray(513 * 2 * 4) }, 'INPUT_TOO_LARGE'],
  ['300×300 above default pixel limit', { kind: 'buffer', width: 300, height: 300, data: new Uint8ClampedArray(360000) }, 'INPUT_TOO_LARGE'],
];
for (const [label, frame, code] of invalidCases) {
  await check(`rejects ${label}`, async () => expectFailure(await SRA.upscaleImageFrameX4(frame), code));
}
await check('maxInputPixels option raises the default limit (mock runtime)', async () => {
  const fake = fakeRuntime((feeds, c, h, w, counters) => fakeOutput(h, w, 0.5, counters));
  const f = { kind: 'buffer', width: 300, height: 300, data: new Uint8ClampedArray(360000) };
  const r = await SRA.upscaleImageFrameX4(f, { maxInputPixels: 300 * 300, session: fakeSession(fake.runtime) });
  assert(r.ok && r.image.width === 1200 && r.image.height === 1200, r.errors[0] && r.errors[0].message);
  return '300×300 accepted with maxInputPixels=90000 → 1200×1200';
});
ORT.resetSuperResolutionForTests();
await check('browser main-thread guard rejects inputs above 64×64', async () =>
  expectFailure(await SRA.upscaleImageFrameX4(makeFrame(65, 64, natural(65, 64)), { assumeMainThread: true }), 'MAIN_THREAD_LIMIT'));
await check('invalid inputs did not initialize the runtime (lazy init)', () => {
  const st = ORT.getSuperResolutionState();
  assert(st.state === 'idle' && !st.runtimeLoaded, `State ${st.state}, runtimeLoaded ${st.runtimeLoaded}`);
  return 'state idle';
});

console.log('\nInference failures and resource cleanup (mock runtime)');
ORT.resetSuperResolutionForTests();
{
  const fake = fakeRuntime(() => {
    throw new Error('simulated WASM abort');
  });
  await check('runtime inference error → SR_INFERENCE_FAILED, input tensor released', async () => {
    const r = await SRA.upscaleImageFrameX4(makeFrame(4, 4, natural(4, 4)), { session: fakeSession(fake.runtime) });
    const msg = expectFailure(r, 'SR_INFERENCE_FAILED');
    assert(r.meta.failedStage === 'inference', 'failedStage');
    assert(fake.counters.inputDisposed === 1, `input disposed ${fake.counters.inputDisposed}x`);
    return msg;
  });
}
ORT.resetSuperResolutionForTests();
{
  const fake = fakeRuntime((feeds, c, h, w, counters) => fakeOutput(h, w, 0.5, counters, { dims: [1, 3, h * 2, w * 2] }));
  await check('wrong output dims → SR_INVALID_OUTPUT, both tensors released', async () => {
    const msg = expectFailure(await SRA.upscaleImageFrameX4(makeFrame(4, 4, natural(4, 4)), { session: fakeSession(fake.runtime) }), 'SR_INVALID_OUTPUT');
    assert(fake.counters.inputDisposed === 1 && fake.counters.outputDisposed === 1, JSON.stringify(fake.counters));
    return msg;
  });
}
ORT.resetSuperResolutionForTests();
{
  const fake = fakeRuntime((feeds, c, h, w, counters) => fakeOutput(h, w, 0.5, counters, { type: 'float16' }));
  await check('wrong output dtype → SR_INVALID_OUTPUT', async () =>
    expectFailure(await SRA.upscaleImageFrameX4(makeFrame(3, 3, natural(3, 3)), { session: fakeSession(fake.runtime) }), 'SR_INVALID_OUTPUT'));
}
ORT.resetSuperResolutionForTests();
{
  const fake = fakeRuntime((feeds, c, h, w, counters) => {
    const out = fakeOutput(h, w, 0.5, counters);
    return { other: out.output };
  });
  await check('missing "output" tensor → SR_INVALID_OUTPUT, stray tensor released', async () => {
    const msg = expectFailure(await SRA.upscaleImageFrameX4(makeFrame(3, 3, natural(3, 3)), { session: fakeSession(fake.runtime) }), 'SR_INVALID_OUTPUT');
    assert(fake.counters.outputDisposed === 1, JSON.stringify(fake.counters));
    return msg;
  });
}
ORT.resetSuperResolutionForTests();
{
  const fake = fakeRuntime(() => new Promise(() => {}));
  await check('stalled inference → SR_TIMEOUT', async () =>
    expectFailure(await SRA.upscaleImageFrameX4(makeFrame(3, 3, natural(3, 3)), { session: fakeSession(fake.runtime), timeoutMs: 250 }), 'SR_TIMEOUT'));
}
ORT.resetSuperResolutionForTests();
await check('tampered model → SR_MODEL_HASH_MISMATCH at initialize', async () => {
  const tampered = MODEL_BYTES.slice();
  tampered[100] ^= 1;
  const r = await SRA.upscaleImageFrameX4(makeFrame(3, 3, natural(3, 3)), {
    session: { modelBytes: tampered, runtime: fakeRuntime(() => ({})).runtime },
  });
  assert(r.meta.failedStage === 'initialize', 'failedStage');
  return expectFailure(r, 'SR_MODEL_HASH_MISMATCH');
});
ORT.resetSuperResolutionForTests();
{
  const fake = fakeRuntime((feeds, c, h, w, counters) => {
    const out = fakeOutput(h, w, 0, counters);
    const d = out.output.data;
    const plane = (h * 4) * (w * 4);
    d.fill(-0.25, 0, plane);
    d.fill(1.75, plane, 2 * plane);
    d.fill(NaN, 2 * plane);
    return out;
  });
  await check('out-of-range output is clamped (<0 → 0, >1 → 255, NaN → 0), tensors released', async () => {
    const r = await SRA.upscaleImageFrameX4(makeFrame(2, 2, () => [10, 20, 30]), { session: fakeSession(fake.runtime) });
    assert(r.ok, r.errors[0] && r.errors[0].message);
    const px = pixel(r.image, 3, 5);
    assert(px.join() === '0,255,0,255', `pixel ${px}`);
    assert(r.meta.clamped.below === 64 && r.meta.clamped.above === 64 && r.meta.clamped.nonFinite === 64, JSON.stringify(r.meta.clamped));
    assert(fake.counters.inputDisposed === 1 && fake.counters.outputDisposed === 1, JSON.stringify(fake.counters));
    return `pixel ${px}, clamped ${JSON.stringify(r.meta.clamped)}`;
  });
}

console.log('\nConversion helpers');
await check('RGBA → NCHW RGB keeps R,G,B planes in order and divides by 255', () => {
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 128, 255, 10]);
  const t = SRA.srRgbaToRgbTensor(rgba, 2, 1);
  const expected = [1, 0, 0, 128 / 255, 0, 1].map(Math.fround);
  assert(Array.from(t.data).every((v, i) => v === expected[i]), `tensor ${Array.from(t.data)}`);
  assert(t.grayscale === false && t.opaque === false, 'flags');
  return `[${Array.from(t.data).map((v) => v.toFixed(4))}]`;
});
await check('NCHW RGB → RGBA rounds v×255 and sets alpha 255', () => {
  const t = new Float32Array([0.5, 1, 0, 0.2, 0.0019, 0.998]);
  const { data } = SRA.srRgbTensorToRgba(t, 2, 1);
  assert(Array.from(data).join() === '128,0,0,255,255,51,254,255', `rgba ${Array.from(data)}`);
  return Array.from(data).join(',');
});
await check('grayscale output uses 0.299/0.587/0.114 weighting', () => {
  const t = new Float32Array([0.2, 0.4, 0.6]);
  const { data } = SRA.srRgbTensorToRgba(t, 1, 1, { grayscale: true });
  const v = Math.round((0.299 * 0.2 + 0.587 * 0.4 + 0.114 * 0.6) * 255);
  assert(data[0] === v && data[1] === v && data[2] === v, `gray ${Array.from(data)}`);
  return `gray ${v}`;
});
await check('alpha bilinear ×4 matches half-pixel reference', () => {
  const src = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]);
  const dst = new Uint8ClampedArray(8 * 4 * 4);
  SRA.srUpscaleAlphaInto(src, 2, 1, dst, 4);
  const row = [];
  for (let x = 0; x < 8; x += 1) row.push(dst[x * 4 + 3]);
  assert(row.join() === '0,0,32,96,159,223,255,255', `row ${row}`);
  return row.join(',');
});

// ---------------------------------------------------------------- real model
console.log('\nReal model (onnxruntime-web 1.31.1, wasm, single thread)');
ORT.resetSuperResolutionForTests();
let importCount = 0;
let createCount = 0;
let realOrt = null;
const SESSION = {
  runtime: {
    moduleUrl: pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href,
    wasmPaths: pathToFileURL(ORT_DIR).href + '/',
    numThreads: 1,
    timeoutMs: 30000,
    importer: async (url) => {
      importCount += 1;
      const mod = await import(url);
      realOrt = mod.InferenceSession ? mod : mod.default;
      return {
        env: realOrt.env,
        Tensor: realOrt.Tensor,
        InferenceSession: {
          create: (...args) => {
            createCount += 1;
            return realOrt.InferenceSession.create(...args);
          },
        },
      };
    },
  },
  modelBytes: MODEL_BYTES,
  executionProviders: ['wasm'],
  timeoutMs: 60000,
};
const up = (frame, extra) => SRA.upscaleImageFrameX4(frame, Object.assign({ session: SESSION }, extra));

function assertX4(result, w, h) {
  assert(result.ok, result.errors[0] && `${result.errors[0].code}: ${result.errors[0].message}`);
  const img = result.image;
  assert(img.kind === 'buffer', 'output kind must be buffer');
  assert(img.width === w * 4 && img.height === h * 4, `output ${img.width}x${img.height}`);
  assert(img.data instanceof Uint8ClampedArray && img.data.length === w * 4 * h * 4 * 4, 'RGBA length');
  assert(result.meta.original.width === w && result.meta.original.height === h, 'meta.original');
  assert(result.meta.output.width === w * 4 && result.meta.output.height === h * 4, 'meta.output');
  assert(result.meta.scale === 4 && result.meta.modelId === 'realesr-general-x4v3', 'meta scale/model');
  assert(result.meta.executionProvider === 'wasm', `provider ${result.meta.executionProvider}`);
}

let rgbResult = null;
await check('RGB 32×24 → valid 128×96 RGBA ImageFrame (first call loads model)', async () => {
  const frame = makeFrame(32, 24, natural(32, 24));
  rgbResult = await up(frame);
  assertX4(rgbResult, 32, 24);
  for (let i = 3; i < rgbResult.image.data.length; i += 4) assert(rgbResult.image.data[i] === 255, 'alpha must stay 255');
  const t = rgbResult.meta.timings;
  return `init ${Math.round(t.initializeMs)}ms, pre ${t.preprocessMs.toFixed(1)}ms, infer ${Math.round(t.inferenceMs)}ms, post ${t.postprocessMs.toFixed(1)}ms, total ${Math.round(rgbResult.meta.durationMs)}ms, alpha=${rgbResult.meta.alpha}`;
});
mem('afterFirstRun');

await check('adapter output equals manual reference pipeline byte-for-byte', async () => {
  const frame = makeFrame(32, 24, natural(32, 24));
  const plane = 32 * 24;
  const t = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    t[i] = frame.data[i * 4] / 255;
    t[plane + i] = frame.data[i * 4 + 1] / 255;
    t[2 * plane + i] = frame.data[i * 4 + 2] / 255;
  }
  const out = await ORT.runSuperResolution(t, [1, 3, 24, 32]);
  const oplane = 128 * 96;
  let mismatches = 0;
  for (let j = 0; j < oplane; j += 1) {
    for (let c = 0; c < 3; c += 1) {
      const v = Math.round(Math.min(1, Math.max(0, out.data[c * oplane + j])) * 255);
      if (rgbResult.image.data[j * 4 + c] !== v) mismatches += 1;
    }
  }
  out.dispose();
  assert(mismatches === 0, `${mismatches} mismatching channel values`);
  return `${oplane * 3} channel values identical`;
});

await check('real output exercises clamping', () => {
  const c = rgbResult.meta.clamped;
  assert(c.below + c.above > 0 && c.nonFinite === 0, JSON.stringify(c));
  return `below 0: ${c.below}, above 1: ${c.above}, non-finite: ${c.nonFinite}`;
});

await check('channel order preserved (R/G/B/white quadrants)', async () => {
  const r = await up(makeFrame(16, 16, (x, y) => (y < 8 ? (x < 8 ? [255, 0, 0] : [0, 255, 0]) : x < 8 ? [0, 0, 255] : [255, 255, 255])));
  assertX4(r, 16, 16);
  const tl = pixel(r.image, 16, 16);
  const tr = pixel(r.image, 48, 16);
  const bl = pixel(r.image, 16, 48);
  const br = pixel(r.image, 48, 48);
  assert(tl[0] > 230 && tl[1] < 25 && tl[2] < 25, `red quadrant ${tl}`);
  assert(tr[1] > 230 && tr[0] < 25 && tr[2] < 25, `green quadrant ${tr}`);
  assert(bl[2] > 230 && bl[0] < 25 && bl[1] < 25, `blue quadrant ${bl}`);
  assert(br[0] > 230 && br[1] > 230 && br[2] > 230, `white quadrant ${br}`);
  return `R ${tl.slice(0, 3)} G ${tr.slice(0, 3)} B ${bl.slice(0, 3)} W ${br.slice(0, 3)}`;
});

await check('normalization: flat mid-gray 128 stays ≈128', async () => {
  const r = await up(makeFrame(16, 16, () => [128, 128, 128]));
  assertX4(r, 16, 16);
  let sum = 0;
  let min = 255;
  let max = 0;
  for (let i = 0; i < r.image.data.length; i += 4) {
    const v = r.image.data[i];
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / (r.image.data.length / 4);
  assert(Math.abs(mean - 128) <= 3, `mean ${mean}`);
  return `mean ${mean.toFixed(2)}, range [${min}, ${max}]`;
});

await check('grayscale image stays exactly gray (R=G=B)', async () => {
  const r = await up(makeFrame(24, 16, (x, y) => {
    const v = (x * 10 + y * 7) % 256;
    return [v, v, v];
  }));
  assertX4(r, 24, 16);
  assert(r.meta.grayscale === true, 'meta.grayscale');
  for (let i = 0; i < r.image.data.length; i += 4) {
    const d = r.image.data;
    assert(d[i] === d[i + 1] && d[i + 1] === d[i + 2], `non-gray pixel at ${i / 4}`);
  }
  return 'all output pixels gray';
});

await check('RGBA alpha preserved: bilinear ×4 alpha, RGB identical to opaque run', async () => {
  const fill = natural(20, 12);
  const withAlpha = makeFrame(20, 12, (x, y) => [...fill(x, y), x < 5 ? 0 : Math.min(255, x * 13 + y * 3)]);
  const opaque = makeFrame(20, 12, fill);
  const a = await up(withAlpha);
  const o = await up(opaque);
  assertX4(a, 20, 12);
  assert(a.meta.alpha === 'bilinear' && o.meta.alpha === 'opaque', 'alpha mode');
  const ref = new Uint8ClampedArray(a.image.data.length);
  SRA.srUpscaleAlphaInto(withAlpha.data, 20, 12, ref, 4);
  let alphaDiff = 0;
  let rgbDiff = 0;
  for (let i = 0; i < ref.length; i += 4) {
    if (a.image.data[i + 3] !== ref[i + 3]) alphaDiff += 1;
    for (let c = 0; c < 3; c += 1) if (a.image.data[i + c] !== o.image.data[i + c]) rgbDiff += 1;
  }
  assert(alphaDiff === 0 && rgbDiff === 0, `alphaDiff ${alphaDiff}, rgbDiff ${rgbDiff}`);
  const transparent = pixel(a.image, 4, 20)[3];
  const right = pixel(a.image, 79, 47)[3];
  assert(transparent === 0, `transparent region alpha ${transparent}`);
  return `alpha at x=4: ${transparent}, at x=79: ${right}; RGB unaffected by alpha`;
});

await check('uniform semi-transparent alpha (128) stays 128 everywhere', async () => {
  const r = await up(makeFrame(9, 7, (x, y) => [x * 20, y * 30, 90, 128]));
  assertX4(r, 9, 7);
  for (let i = 3; i < r.image.data.length; i += 4) assert(r.image.data[i] === 128, `alpha ${r.image.data[i]}`);
  return '36×28 alpha all 128';
});

for (const [w, h] of [[40, 8], [8, 40], [17, 23], [3, 5], [1, 1], [2, 1]]) {
  await check(`${w}×${h} → exactly ${w * 4}×${h * 4}`, async () => {
    const r = await up(makeFrame(w, h, natural(w, h)));
    assertX4(r, w, h);
    return `${Math.round(r.meta.timings.inferenceMs)}ms`;
  });
}

await check('canvas-kind ImageFrame input is read via getFramePixels', async () => {
  const src = makeFrame(6, 4, natural(6, 4));
  const canvasFrame = {
    kind: 'canvas',
    width: 6,
    height: 4,
    canvas: { getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(src.data) }) }) },
  };
  const r = await up(canvasFrame);
  assertX4(r, 6, 4);
  return `output kind ${r.image.kind}`;
});

await check('source frame is not mutated', async () => {
  const frame = makeFrame(12, 10, (x, y) => [...natural(12, 10)(x, y), 200]);
  const before = new Uint8ClampedArray(frame.data);
  const keys = JSON.stringify(Object.keys(frame));
  const r = await up(frame);
  assertX4(r, 12, 10);
  assert(frame.width === 12 && frame.height === 10 && frame.kind === 'buffer', 'frame fields changed');
  assert(JSON.stringify(Object.keys(frame)) === keys, 'frame keys changed');
  assert(r.image !== frame && r.image.data !== frame.data && r.image.data.buffer !== frame.data.buffer, 'output aliases input');
  for (let i = 0; i < before.length; i += 1) assert(before[i] === frame.data[i], `byte ${i} changed`);
  return 'pixels, dimensions and keys unchanged';
});

await check('real tensors are disposed after each run', async () => {
  const proto = realOrt.Tensor.prototype;
  const original = proto.dispose;
  let count = 0;
  proto.dispose = function () {
    count += 1;
    return original.call(this);
  };
  try {
    const r = await up(makeFrame(8, 8, natural(8, 8)));
    assertX4(r, 8, 8);
  } finally {
    proto.dispose = original;
  }
  assert(count >= 2, `dispose called ${count}x`);
  return `dispose called ${count}x (input + output)`;
});

await check('concurrent calls are serialized and all succeed', async () => {
  const sizes = [[10, 10], [7, 13], [16, 4]];
  const results = await Promise.all(sizes.map(([w, h]) => up(makeFrame(w, h, natural(w, h)))));
  results.forEach((r, i) => assertX4(r, sizes[i][0], sizes[i][1]));
  return `${results.length} results`;
});

console.log('\nTiming and memory (real model)');
for (const [w, h] of [[64, 64], [128, 128], [256, 256]]) {
  await check(`${w}×${h} → ${w * 4}×${h * 4} timing`, async () => {
    const r = await up(makeFrame(w, h, natural(w, h)));
    assertX4(r, w, h);
    const t = r.meta.timings;
    timingRows.push({ input: `${w}x${h}`, output: `${w * 4}x${h * 4}`, ...t, durationMs: r.meta.durationMs, estimateMB: r.meta.memoryEstimate.totalBytes / 1048576 });
    mem(`after${w}`);
    return `total ${Math.round(r.meta.durationMs)}ms (pre ${t.preprocessMs.toFixed(1)}, infer ${Math.round(t.inferenceMs)}, post ${t.postprocessMs.toFixed(1)}), estimate ${(r.meta.memoryEstimate.totalBytes / 1048576).toFixed(1)} MB`;
  });
}
await check('repeated 64×64 runs do not grow memory unboundedly', async () => {
  if (global.gc) global.gc();
  const startRss = process.memoryUsage().rss;
  for (let i = 0; i < 8; i += 1) {
    const r = await up(makeFrame(64, 64, natural(64, 64)));
    assertX4(r, 64, 64);
  }
  const growthMB = (process.memoryUsage().rss - startRss) / 1048576;
  assert(growthMB < 64, `rss grew ${growthMB.toFixed(1)} MB`);
  return `rss change over 8 runs: ${growthMB.toFixed(1)} MB`;
});

await check('runtime imported once and model session created once', () => {
  assert(importCount === 1, `runtime imported ${importCount}x`);
  assert(createCount === 1, `session created ${createCount}x`);
  return `imports ${importCount}, session creations ${createCount}`;
});
mem('end');
ORT.resetSuperResolutionForTests();

console.log('\nMemory (MB):');
for (const [label, m] of Object.entries(memory)) {
  console.log(`  ${label.padEnd(14)} rss ${m.rssMB}  heap ${m.heapUsedMB}  arrayBuffers ${m.arrayBuffersMB}`);
}
console.log('\n----------------------------------------');
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
