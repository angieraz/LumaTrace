/**
 * Stage 5.2D — NAFNet adapter + quality-gate verification (Node, WASM).
 * Usage: node scripts/nafnet/verify-nafnet-adapter.mjs
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import crypto from 'crypto';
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
    console.error(`\n✗ Adapter verification killed after ${HARD_LIMIT_MS}ms.`);
    process.exit(1);
  }
  process.exit(result.status === null ? 1 : result.status);
}

const require = createRequire(import.meta.url);
const frames = require(path.join(root, 'core', 'image-frame.js'));
require(path.join(root, 'core', 'result.js'));
const gates = require(path.join(root, 'core', 'quality', 'nafnet-quality-gates.js'));
const NA = require(path.join(root, 'core', 'adapters', 'nafnet-deblur-adapter.js'));

const MODEL_PATH = path.join(root, 'vendor', 'models', 'nafnet-gopro-w32', 'nafnet-gopro-w32.onnx');
const MODEL_BYTES = new Uint8Array(fs.readFileSync(MODEL_PATH));
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const QUALITY = path.join(root, 'docs', 'research', 'nafnet-quality');

const sessionOpts = {
  modelBytes: MODEL_BYTES,
  runtime: {
    moduleUrl: pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href,
    wasmPaths: pathToFileURL(ORT_DIR).href + '/',
    numThreads: 1,
  },
  allowByteLengthMismatch: false,
};

let failed = 0;
let passed = 0;
const memory = {};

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

function cloneFrame(frame) {
  return frames.createFrameFromBuffer(frame.width, frame.height, new Uint8ClampedArray(frame.data));
}

console.log('LumaTrace Stage 5.2D — NAFNet adapter + quality gates\n');
mem('start');

console.log('Quality gates (unit)');
await check('Gate A rejects NaN', () => {
  const h = 8;
  const w = 8;
  const t = new Float32Array(3 * h * w);
  t[0] = NaN;
  const e = gates.evaluateNafnetQualityGates(t, { height: h, width: w });
  assert(!e.accepted && e.decision === 'rejected', 'should reject');
  assert(e.gates.some((g) => g.gate === 'A_numerical_integrity' && g.decision === 'rejected'), 'gate A');
});

await check('Gate A rejects Infinity and bad dims', () => {
  const h = 8;
  const w = 8;
  const t = new Float32Array(3 * h * w);
  t[1] = Infinity;
  assert(!gates.evaluateNafnetQualityGates(t, { height: h, width: w }).accepted, 'inf');
  assert(!gates.evaluateNafnetQualityGates(new Float32Array(10), { height: h, width: w }).accepted, 'dims');
});

await check('Gate B rejects high clipPct / maxAbs using calibrated thresholds', () => {
  const h = 16;
  const w = 16;
  const t = new Float32Array(3 * h * w);
  // ~80% above 1
  for (let i = 0; i < t.length; i += 1) t[i] = i % 5 === 0 ? 0.5 : 50;
  const e = gates.evaluateNafnetQualityGates(t, { height: h, width: w });
  assert(!e.accepted, 'reject');
  assert(e.gates.some((g) => g.gate === 'B_clipping_risk' && g.decision === 'rejected'), 'gate B');
  assert(gates.NAFNET_GATE_THRESHOLDS.maxClipPct === 25, 'threshold evidence');
  assert(gates.NAFNET_GATE_THRESHOLDS.maxAbsValue === 2.5, 'maxAbs evidence');
});

await check('Gate B accepts mild overshoot like stable 5.2C runs', () => {
  const h = 16;
  const w = 16;
  const t = new Float32Array(3 * h * w);
  for (let i = 0; i < t.length; i += 1) t[i] = 0.4 + (i % 7) * 0.01;
  t[0] = 1.05; // tiny overshoot
  t[1] = -0.02;
  const e = gates.evaluateNafnetQualityGates(t, { height: h, width: w });
  assert(e.accepted, 'accept ' + e.decision);
});

await check('Gate C is diagnostic-only', () => {
  const h = 8;
  const w = 8;
  const t = new Float32Array(3 * h * w).fill(0.5);
  const e = gates.evaluateNafnetQualityGates(t, { height: h, width: w, inputNchw: t.slice() });
  const c = e.gates.find((g) => g.gate === 'C_output_integrity');
  assert(c && c.decision === 'diagnostic', 'diagnostic');
  assert(c.meta && c.meta.enforcing === false, 'not enforcing');
});

console.log('\nAdapter helpers');
await check('padding zero right/bottom and crop round-trip', () => {
  const h = 10;
  const w = 14;
  const src = new Float32Array(3 * h * w);
  for (let i = 0; i < src.length; i += 1) src[i] = (i % 97) / 97;
  const padded = NA.padNchwZero(src, h, w, 16);
  assert(padded.padH === 6 && padded.padW === 2, 'pad amounts');
  assert(padded.dims[2] === 16 && padded.dims[3] === 16, 'dims');
  // zeros on pad region
  assert(padded.data[15 * 16 + 15] === 0, 'corner pad zero');
  const cropped = NA.cropNchw(padded.data, 16, 16, h, w);
  assert(cropped.length === src.length, 'len');
  for (let i = 0; i < src.length; i += 1) assert(Math.abs(cropped[i] - src[i]) < 1e-7, 'rt ' + i);
});

await check('RGBA→NCHW RGB order and alpha restore', () => {
  const frame = makeFrame(4, 4, (x, y) => [10 * x, 20 * y, 30, 128 + x]);
  const nchw = NA.rgbaToNchw(frame.data, 4, 4);
  assert(Math.abs(nchw[0] - 0) < 1e-6, 'R00');
  assert(Math.abs(nchw[1] - 10 / 255) < 1e-6, 'R10'); // x=1,y=0
  assert(Math.abs(nchw[16] - 0) < 1e-6, 'G00');
  const out = NA.nchwToRgbaClamped(nchw, 4, 4, frame.data);
  assert(out[3] === 128, 'alpha');
  assert(out[7] === 129, 'alpha x1');
});

await check('model SHA-256 pin', () => {
  const hash = crypto.createHash('sha256').update(MODEL_BYTES).digest('hex');
  assert(hash === NA.NAFNET_MODEL.sha256, hash);
  assert(MODEL_BYTES.byteLength === NA.NAFNET_MODEL.byteLength, 'size');
});

console.log('\nReal WASM inference');
mem('beforeSession');
await check('session loads once', async () => {
  const s1 = await NA.ensureNafnetSession(sessionOpts);
  const s2 = await NA.ensureNafnetSession(sessionOpts);
  assert(s1 === s2, 'reuse');
  const st = NA.getNafnetDeblurState();
  assert(st.ready, 'ready');
  return `createMs=${Math.round(st.sessionInfo.sessionCreateMs)}`;
});
mem('afterSession');

await check('synthetic 64×64 deblur succeeds with meta', async () => {
  // Soft natural gradient (harsh checkerboards are known to explode — covered by Gate B unit tests).
  const frame = makeFrame(64, 64, (x, y) => [
    Math.round(90 + 40 * Math.sin(x / 9) + 20 * (y / 63)),
    Math.round(110 + 35 * Math.cos(y / 11)),
    Math.round(130 - 25 * (x / 63)),
    200,
  ]);
  const before = Uint8ClampedArray.from(frame.data);
  const result = await NA.deblurImageFrame(frame, { session: sessionOpts, assumeMainThread: false });
  assert(result.ok, JSON.stringify(result.errors));
  assert(result.image.width === 64 && result.image.height === 64, 'size');
  assert(result.meta.modelSha256 === NA.NAFNET_MODEL.sha256, 'sha');
  assert(result.meta.padding, 'padding');
  assert(result.meta.qualityGates && result.meta.qualityGates.accepted, 'gates');
  assert(result.meta.inferenceMs > 0, 'timing');
  for (let i = 0; i < before.length; i += 1) assert(frame.data[i] === before[i], 'immutable src');
  for (let i = 0; i < 64 * 64; i += 1) assert(result.image.data[i * 4 + 3] === 200, 'alpha');
  return `infer=${Math.round(result.meta.inferenceMs)}ms clip%=${result.meta.clipping.clipPct.toFixed(2)}`;
});

await check('rejects oversize input without inference', async () => {
  const frame = makeFrame(400, 400, () => [10, 20, 30, 255]);
  const result = await NA.deblurImageFrame(frame, {
    session: sessionOpts,
    assumeMainThread: false,
    maxInputPixels: 256 * 256,
  });
  assert(!result.ok, 'fail');
  assert(result.errors[0].code === 'INPUT_TOO_LARGE', result.errors[0].code);
});

await check('rejects above hard max 1024 side without inference', async () => {
  const frame = makeFrame(1025, 64, () => [10, 20, 30, 255]);
  const result = await NA.deblurImageFrame(frame, {
    session: sessionOpts,
    assumeMainThread: false,
    maxInputPixels: NA.NAFNET_HARD_MAX_INPUT_PIXELS,
  });
  assert(!result.ok, 'fail');
  assert(result.errors[0].code === 'INPUT_TOO_LARGE', result.errors[0].code);
});

console.log('\nBenchmark regression (gates vs known cases)');
// Thresholds were fixed from full 5.2C stats BEFORE these checks — do not retune here.
const successCases = [
  { id: 'realish_img104_shake', f32: 'blurred/realish_img104_shake.f32', w: 256, h: 256 },
  { id: 'photo_img1_motion', f32: 'blurred/photo_img1_motion.f32', w: 256, h: 256 },
];
const catastrophicInputs = [
  { id: 'real_img0_as_is', f32: 'real_inputs/real_img0_as_is.f32', w: 256, h: 256 },
  { id: 'real_img13_as_is', f32: 'real_inputs/real_img13_as_is.f32', w: 256, h: 256 },
];

for (const c of successCases) {
  await check(`accepts known-good ${c.id}`, async () => {
    if (!fs.existsSync(path.join(QUALITY, c.f32))) throw new Error('missing artifact ' + c.f32);
    const frame = f32ToFrame(c.f32, c.w, c.h);
    const result = await NA.deblurImageFrame(frame, { session: sessionOpts, assumeMainThread: false });
    assert(result.ok, JSON.stringify(result.errors));
    assert(result.meta.qualityGates.decision !== 'rejected', 'not rejected');
    return `PSNR-case infer=${Math.round(result.meta.inferenceMs)}ms clip%=${result.meta.clipping.clipPct.toFixed(3)}`;
  });
}

for (const c of catastrophicInputs) {
  await check(`rejects known-bad ${c.id}`, async () => {
    if (!fs.existsSync(path.join(QUALITY, c.f32))) throw new Error('missing artifact ' + c.f32);
    const frame = f32ToFrame(c.f32, c.w, c.h);
    const result = await NA.deblurImageFrame(frame, { session: sessionOpts, assumeMainThread: false });
    assert(!result.ok, 'must not publish image');
    assert(result.image == null, 'no image');
    assert(result.errors[0].code === 'NAFNET_QUALITY_REJECTED', result.errors[0].code);
    assert(result.meta.qualityGates && result.meta.qualityGates.decision === 'rejected', 'rejected');
    return `clip%=${result.meta.clipping.clipPct.toFixed(2)} maxAbs=${result.meta.clipping.maxAbs.toFixed(2)}`;
  });
}

await check('release session', async () => {
  await NA.releaseNafnetSession();
  assert(!NA.getNafnetDeblurState().ready, 'not ready');
});

mem('end');
console.log('\nMemory (MB):', memory);
console.log(`\nAdapter: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
