/**
 * LumaTrace Stage 4.2A — isolated Real-ESRGAN ×4 / ONNX Runtime Web verification (Node, WASM).
 * No browser, no UI, no network. Runs itself in a child process under a hard wall-clock limit,
 * because synchronous WASM inference blocks the event loop and in-process timers.
 *
 * Usage: node scripts/verify-super-resolution.mjs [--json report.json]
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import crypto from 'crypto';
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
const adapterPath = path.join(root, 'core', 'adapters', 'onnx-runtime-adapter.js');
const SR = require(adapterPath);

const MODEL_PATH = path.join(root, 'vendor', 'models', 'realesr-general-x4v3', 'realesr-general-x4v3.onnx');
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const ASSET_SHA256 = {
  'vendor/models/realesr-general-x4v3/realesr-general-x4v3.onnx':
    '1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112',
  'vendor/onnxruntime/ort.wasm.min.mjs': 'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234',
  'vendor/onnxruntime/ort-wasm-simd-threaded.mjs':
    '30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3',
  'vendor/onnxruntime/ort-wasm-simd-threaded.wasm':
    '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
};
const RUNTIME_OPTIONS = {
  moduleUrl: pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href,
  wasmPaths: pathToFileURL(ORT_DIR).href + '/',
  numThreads: 1,
  timeoutMs: 30000,
};

const report = {
  stage: '4.2A',
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
  ortVersion: null,
  assets: {},
  metadata: null,
  inference: [],
  memory: {},
  checks: [],
};
let failed = 0;

function mem(label) {
  const m = process.memoryUsage();
  const mb = (n) => Math.round((n / 1048576) * 10) / 10;
  report.memory[label] = { rssMB: mb(m.rss), heapUsedMB: mb(m.heapUsed), externalMB: mb(m.external), arrayBuffersMB: mb(m.arrayBuffers) };
}

async function check(name, fn) {
  const started = performance.now();
  try {
    const detail = await fn();
    const ms = Math.round(performance.now() - started);
    report.checks.push({ name, ok: true, ms, detail });
    console.log(`  ✓ ${name} (${ms}ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    failed += 1;
    report.checks.push({ name, ok: false, error: err.message });
    console.log(`  ✗ ${name}\n      ${err.stack || err.message}`);
  }
}

async function expectReject(promiseOrFn, matcher) {
  try {
    await (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn);
  } catch (err) {
    if (matcher instanceof RegExp ? matcher.test(err.message) : err.code === matcher) return err.message;
    throw new Error(`Rejected with unexpected error: ${err.code || ''} ${err.message}`);
  }
  throw new Error('Expected rejection, but it resolved.');
}

function syntheticImage(h, w) {
  const data = new Float32Array(3 * h * w);
  const plane = h * w;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const checker = ((x >> 2) + (y >> 2)) & 1;
      data[i] = x / Math.max(1, w - 1);
      data[plane + i] = y / Math.max(1, h - 1);
      data[2 * plane + i] = checker ? 0.85 : 0.15;
    }
  }
  return data;
}

function stats(data) {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let nonFinite = 0;
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i];
    if (!Number.isFinite(v)) {
      nonFinite += 1;
      continue;
    }
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { min, max, mean: sum / (data.length - nonFinite), nonFinite };
}

function round(n, d = 4) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

async function runInference(h, w) {
  const input = syntheticImage(h, w);
  const result = await SR.runSuperResolution(input, [1, 3, h, w], { timeoutMs: 120000 });
  const expected = [1, 3, h * 4, w * 4];
  if (result.dims.join(',') !== expected.join(',')) {
    throw new Error(`Output dims ${result.dims} != ${expected}`);
  }
  if (result.data.length !== 3 * h * 4 * w * 4) throw new Error('Output data length mismatch');
  const inS = stats(input);
  const outS = stats(result.data);
  if (outS.nonFinite) throw new Error(`${outS.nonFinite} non-finite output values`);
  if (Math.abs(outS.mean - inS.mean) > 0.05) {
    throw new Error(`Output mean ${outS.mean} deviates from input mean ${inS.mean}`);
  }
  report.inference.push({
    input: [1, 3, h, w],
    output: result.dims,
    elapsedMs: Math.round(result.elapsedMs),
    inputMean: round(inS.mean),
    outputMean: round(outS.mean),
    outputMin: round(outS.min),
    outputMax: round(outS.max),
  });
  return `${w}x${h} → ${result.width}x${result.height} in ${Math.round(result.elapsedMs)}ms, mean ${round(inS.mean, 3)}→${round(outS.mean, 3)}, range [${round(outS.min, 3)}, ${round(outS.max, 3)}]`;
}

console.log('LumaTrace Stage 4.2A — Super-Resolution verification (Node, WASM single-thread)\n');
mem('start');

console.log('Local assets');
await check('vendored model and runtime files match pinned SHA-256', () => {
  for (const [rel, expected] of Object.entries(ASSET_SHA256)) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) throw new Error(`Missing ${rel}`);
    const bytes = fs.readFileSync(file);
    const actual = crypto.createHash('sha256').update(bytes).digest('hex');
    if (actual !== expected) throw new Error(`${rel}: expected ${expected}, got ${actual}`);
    report.assets[rel] = { bytes: bytes.length, sha256: actual };
  }
  return `${Object.keys(ASSET_SHA256).length} files`;
});

console.log('\nRuntime and model');
let ortApi = null;
await check('ONNX Runtime Web initializes from vendor/onnxruntime', async () => {
  ortApi = await SR.ensureOrtRuntime(RUNTIME_OPTIONS);
  report.ortVersion = ortApi.env.versions && ortApi.env.versions.web;
  if (report.ortVersion !== '1.31.1') throw new Error(`Expected ORT 1.31.1, got ${report.ortVersion}`);
  return `onnxruntime-web ${report.ortVersion}, numThreads=${ortApi.env.wasm.numThreads}`;
});
mem('afterRuntime');

await check('model loads once with SHA-256 verification (wasm EP)', async () => {
  const bytes = new Uint8Array(fs.readFileSync(MODEL_PATH));
  const s = await SR.ensureSuperResolutionSession({ modelBytes: bytes, executionProviders: ['wasm'], timeoutMs: 60000 });
  const again = await SR.ensureSuperResolutionSession({ modelBytes: bytes });
  if (s !== again) throw new Error('Second ensure call created a new session');
  const st = SR.getSuperResolutionState();
  if (!st.ready) throw new Error(`State is ${st.state}`);
  return `session created in ${Math.round(st.sessionInfo.sessionCreateMs)}ms, reused on second call`;
});
mem('afterModelLoad');

await check('actual model metadata matches the ×4 contract', () => {
  const info = SR.getSuperResolutionState().sessionInfo;
  report.metadata = info;
  const input = info.inputMetadata[0];
  const output = info.outputMetadata[0];
  if (input.name !== 'input' || output.name !== 'output') throw new Error('Unexpected I/O names');
  if (input.type !== 'float32' || output.type !== 'float32') throw new Error('Unexpected I/O types');
  if (JSON.stringify(input.shape) !== JSON.stringify([1, 3, 'height', 'width'])) {
    throw new Error(`Unexpected input shape ${JSON.stringify(input.shape)}`);
  }
  if (JSON.stringify(output.shape) !== JSON.stringify([1, 3, 'height_x4', 'width_x4'])) {
    throw new Error(`Unexpected output shape ${JSON.stringify(output.shape)}`);
  }
  return `input ${input.type}${JSON.stringify(input.shape)} → output ${output.type}${JSON.stringify(output.shape)}`;
});

console.log('\nSynthetic ×4 inference');
await check('32×32 synthetic inference → 128×128', () => runInference(32, 32));
await check('non-square 40×24 inference → 160×96', () => runInference(24, 40));
await check('odd-size 17×23 inference → 68×92', () => runInference(23, 17));
await check('64×64 timing sample', () => runInference(64, 64));
await check('128×128 timing sample', () => runInference(128, 128));
mem('afterInference128');
await check('256×256 timing sample (proposed tile size)', () => runInference(256, 256));
mem('afterInference256');

console.log('\nInvalid input (rejected before inference)');
const okData = syntheticImage(8, 8);
await check('rejects non-Float32Array data', () =>
  expectReject(() => SR.runSuperResolution(new Uint8Array(192), [1, 3, 8, 8]), /Float32Array/));
await check('rejects wrong rank', () => expectReject(() => SR.runSuperResolution(okData, [3, 8, 8]), /rank 4/));
await check('rejects batch size ≠ 1', () =>
  expectReject(() => SR.runSuperResolution(new Float32Array(384), [2, 3, 8, 8]), /Batch size/));
await check('rejects 4-channel input', () =>
  expectReject(() => SR.runSuperResolution(new Float32Array(256), [1, 4, 8, 8]), /3 channels/));
await check('rejects data/dims length mismatch', () =>
  expectReject(() => SR.runSuperResolution(okData, [1, 3, 8, 9]), /does not match/));
await check('rejects NaN values', () => {
  const bad = okData.slice();
  bad[5] = NaN;
  return expectReject(() => SR.runSuperResolution(bad, [1, 3, 8, 8]), /finite and within/);
});
await check('rejects values outside [0, 1]', () => {
  const bad = okData.slice();
  bad[0] = 255;
  return expectReject(() => SR.runSuperResolution(bad, [1, 3, 8, 8]), /within \[0, 1\]/);
});
await check('rejects zero-size input', () =>
  expectReject(() => SR.runSuperResolution(new Float32Array(0), [1, 3, 0, 8]), /positive integers/));
await check('rejects input above untiled size limit', () =>
  expectReject(() => SR.runSuperResolution(new Float32Array(3 * 513 * 8), [1, 3, 513, 8]), /tiling/));
await check('session still usable after rejected inputs', () => runInference(8, 8));

console.log('\nFailure and timeout handling');
await SR.releaseSuperResolutionSession();
await check('inference before session is ready is rejected', () =>
  expectReject(() => SR.runSuperResolution(okData, [1, 3, 8, 8]), /not ready/));
await check('missing model file is reported', async () => {
  const msg = await expectReject(
    SR.ensureSuperResolutionSession({
      modelUrl: path.join(root, 'vendor', 'models', 'missing.onnx'),
      fetchModel: async (p) => fs.readFileSync(p),
      timeoutMs: 5000,
    }),
    /ENOENT/
  );
  if (SR.getSuperResolutionState().state !== 'error') throw new Error('State not set to error');
  return msg.split('\n')[0];
});
await check('tampered model bytes are rejected by SHA-256 check', () => {
  const tampered = new Uint8Array(fs.readFileSync(MODEL_PATH));
  tampered[tampered.length - 1] ^= 0xff;
  return expectReject(SR.ensureSuperResolutionSession({ modelBytes: tampered, timeoutMs: 10000 }), 'SR_MODEL_HASH_MISMATCH');
});
await check('corrupt ONNX bytes are rejected by the runtime', async () => {
  const garbage = new Uint8Array(4096).fill(7);
  const hash = await SR.srSha256Hex(garbage);
  return expectReject(
    SR.ensureSuperResolutionSession({ modelBytes: garbage, expectedSha256: hash, timeoutMs: 10000 }),
    /./
  );
});
await check('invalid timeout value is rejected', () => expectReject(SR.srWithTimeout(Promise.resolve(1), NaN, 'x'), /Invalid timeout/));

SR.resetSuperResolutionForTests();
await check('runtime import timeout is enforced', () =>
  expectReject(SR.ensureOrtRuntime({ importer: () => new Promise(() => {}), timeoutMs: 200 }), 'SR_TIMEOUT'));

function fakeRuntime(overrides) {
  const api = {
    env: { wasm: {} },
    Tensor: function Tensor(type, data, dims) {
      Object.assign(this, { type, data, dims });
    },
    InferenceSession: {
      create: async () => ({
        inputNames: ['input'],
        outputNames: ['output'],
        inputMetadata: [{ name: 'input', isTensor: true, type: 'float32', shape: [1, 3, 'height', 'width'] }],
        outputMetadata: [{ name: 'output', isTensor: true, type: 'float32', shape: [1, 3, 'height_x4', 'width_x4'] }],
        run: () => new Promise(() => {}),
        release: async () => {},
      }),
      ...overrides,
    },
  };
  return { importer: async () => api, timeoutMs: 1000 };
}
const fakeBytes = new Uint8Array([1, 2, 3, 4]);
const fakeHash = await SR.srSha256Hex(fakeBytes);

SR.resetSuperResolutionForTests();
await check('model load timeout is enforced', () =>
  expectReject(
    SR.ensureSuperResolutionSession({
      runtime: fakeRuntime({ create: () => new Promise(() => {}) }),
      modelBytes: fakeBytes,
      expectedSha256: fakeHash,
      timeoutMs: 300,
    }),
    'SR_TIMEOUT'
  ));

SR.resetSuperResolutionForTests();
await check('inference timeout is enforced', async () => {
  await SR.ensureSuperResolutionSession({ runtime: fakeRuntime(), modelBytes: fakeBytes, expectedSha256: fakeHash, timeoutMs: 1000 });
  return expectReject(SR.runSuperResolution(okData, [1, 3, 8, 8], { timeoutMs: 300 }), 'SR_TIMEOUT');
});

SR.resetSuperResolutionForTests();
await check('unexpected model I/O names are rejected', () =>
  expectReject(
    SR.ensureSuperResolutionSession({
      runtime: fakeRuntime({
        create: async () => ({ inputNames: ['x'], outputNames: ['y'], inputMetadata: [], outputMetadata: [] }),
      }),
      modelBytes: fakeBytes,
      expectedSha256: fakeHash,
    }),
    /Unexpected model inputs/
  ));
SR.resetSuperResolutionForTests();
mem('end');

console.log('\nMemory (MB):');
for (const [label, m] of Object.entries(report.memory)) {
  console.log(`  ${label.padEnd(18)} rss ${m.rssMB}  heap ${m.heapUsedMB}  external ${m.externalMB}  arrayBuffers ${m.arrayBuffersMB}`);
}

const jsonIndex = process.argv.indexOf('--json');
if (jsonIndex !== -1 && process.argv[jsonIndex + 1]) {
  fs.writeFileSync(process.argv[jsonIndex + 1], JSON.stringify(report, null, 2));
}

console.log('\n----------------------------------------');
const passed = report.checks.filter((c) => c.ok).length;
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
