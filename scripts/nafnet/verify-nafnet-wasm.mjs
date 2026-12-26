/**
 * Stage 5.2B — NAFNet-GoPro-w32 ONNX Runtime Web 1.31.1 WASM verification (Node).
 * Isolated harness: does not touch Upscale adapter, engine, or UI.
 *
 * Usage: node scripts/nafnet/verify-nafnet-wasm.mjs [--json report.json]
 */
import { spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import {
  NAFNET_MODEL,
  ORT_ASSETS,
  syntheticNchw,
  rgbaToNchwFloat01,
  syntheticRgba,
  prepareInferenceInput,
  postprocessOutput,
  tensorStats,
  maxAbsDiff,
  round,
} from './nafnet-wasm-lib.mjs';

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
    console.error(`\n✗ NAFNet WASM verification killed after hard limit of ${HARD_LIMIT_MS}ms.`);
    process.exit(1);
  }
  if (result.error) {
    console.error(`\n✗ Failed to run verification child: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status === null ? 1 : result.status);
}

const MODEL_PATH = path.join(root, NAFNET_MODEL.relativePath);
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const RUNTIME_OPTIONS = {
  moduleUrl: pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href,
  wasmPaths: pathToFileURL(ORT_DIR).href + '/',
  numThreads: 1,
};

const SIZES = [
  [16, 16],
  [32, 32],
  [64, 64],
  [128, 128],
  [256, 256],
];
const PADDED_SIZES = [
  [100, 80],
  [255, 255],
  [37, 19],
];

const report = {
  stage: '5.2B',
  environment: 'node-wasm',
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
  ortVersion: null,
  assets: {},
  metadata: null,
  sessionCreateMs: null,
  inference: [],
  preprocessPath: null,
  paddingStrategy: 'constant-zero right/bottom (matches F.pad default)',
  memory: {},
  checks: [],
  verdict: null,
};
let failed = 0;

function mem(label) {
  const m = process.memoryUsage();
  const mb = (n) => Math.round((n / 1048576) * 10) / 10;
  report.memory[label] = {
    rssMB: mb(m.rss),
    heapUsedMB: mb(m.heapUsed),
    externalMB: mb(m.external),
    arrayBuffersMB: mb(m.arrayBuffers),
  };
}

async function check(name, fn) {
  const started = performance.now();
  try {
    const detail = await fn();
    const ms = Math.round(performance.now() - started);
    report.checks.push({ name, ok: true, ms, detail });
    console.log(`  ✓ ${name} (${ms}ms)${detail ? ` — ${detail}` : ''}`);
    return detail;
  } catch (err) {
    failed += 1;
    report.checks.push({ name, ok: false, error: err.message });
    console.log(`  ✗ ${name}\n      ${err.stack || err.message}`);
    return null;
  }
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runOne(session, ort, height, width, label) {
  const input = syntheticNchw(height, width);
  const prepared = prepareInferenceInput(input, height, width);
  const feeds = {
    [NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
  };
  const t0 = performance.now();
  const results = await session.run(feeds);
  const elapsedMs = performance.now() - t0;
  const tensor = results[NAFNET_MODEL.outputName];
  if (!tensor) throw new Error('Missing output tensor');
  const outDims = tensor.dims.slice();
  if (outDims.join(',') !== prepared.dims.join(',')) {
    throw new Error(`Padded output dims ${outDims} != ${prepared.dims}`);
  }
  const cropped = postprocessOutput(tensor.data, prepared);
  if (cropped.length !== 3 * height * width) {
    throw new Error(`Cropped length ${cropped.length} != ${3 * height * width}`);
  }
  const inS = tensorStats(input);
  const outS = tensorStats(cropped);
  if (outS.nonFinite) throw new Error(`${outS.nonFinite} non-finite output values`);
  const identical = maxAbsDiff(input, cropped) === 0;
  const entry = {
    label,
    input: [1, 3, height, width],
    padded: prepared.dims.slice(),
    padH: prepared.padH,
    padW: prepared.padW,
    outputCropped: [1, 3, height, width],
    elapsedMs: round(elapsedMs, 1),
    inputMean: round(inS.mean),
    outputMean: round(outS.mean),
    outputMin: round(outS.min),
    outputMax: round(outS.max),
    maxAbsVsInput: round(maxAbsDiff(input, cropped), 6),
    identicalToInput: identical,
  };
  report.inference.push(entry);
  if (identical && height >= 32) {
    throw new Error('Output identical to nontrivial input — model likely not running');
  }
  return `${width}x${height} pad+(${prepared.padW},${prepared.padH}) in ${Math.round(elapsedMs)}ms, out range [${round(outS.min, 3)}, ${round(outS.max, 3)}]`;
}

console.log('LumaTrace Stage 5.2B — NAFNet WASM verification (Node, ORT Web 1.31.1)\n');
mem('start');

console.log('Local assets');
await check('vendored NAFNet ONNX SHA-256 matches Stage 5.2A pin', () => {
  if (!fs.existsSync(MODEL_PATH)) throw new Error(`Missing ${MODEL_PATH}`);
  const bytes = fs.readFileSync(MODEL_PATH);
  if (bytes.length !== NAFNET_MODEL.byteLength) {
    throw new Error(`byteLength ${bytes.length} != ${NAFNET_MODEL.byteLength}`);
  }
  const actual = crypto.createHash('sha256').update(bytes).digest('hex');
  if (actual !== NAFNET_MODEL.sha256) {
    throw new Error(`expected ${NAFNET_MODEL.sha256}, got ${actual}`);
  }
  report.assets[NAFNET_MODEL.relativePath] = { bytes: bytes.length, sha256: actual };
  return `${bytes.length} bytes`;
});

await check('vendored ORT Web assets match pinned SHA-256', () => {
  for (const [rel, expected] of Object.entries(ORT_ASSETS)) {
    if (rel === 'version') continue;
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) throw new Error(`Missing ${rel}`);
    const actual = sha256File(file);
    if (actual !== expected) throw new Error(`${rel}: expected ${expected}, got ${actual}`);
    report.assets[rel] = { bytes: fs.statSync(file).size, sha256: actual };
  }
  return `ORT ${ORT_ASSETS.version}`;
});

console.log('\nRuntime and session');
let ort = null;
let session = null;

await check('ONNX Runtime Web 1.31.1 loads from vendor/onnxruntime', async () => {
  const mod = await import(RUNTIME_OPTIONS.moduleUrl);
  const api = mod && (mod.InferenceSession ? mod : mod.default);
  if (!api || !api.InferenceSession || !api.Tensor || !api.env) {
    throw new Error('ORT module missing InferenceSession/Tensor/env');
  }
  api.env.wasm.wasmPaths = RUNTIME_OPTIONS.wasmPaths;
  api.env.wasm.numThreads = RUNTIME_OPTIONS.numThreads;
  api.env.wasm.proxy = false;
  ort = api;
  report.ortVersion = api.env.versions && api.env.versions.web;
  if (report.ortVersion !== '1.31.1') {
    throw new Error(`Expected ORT 1.31.1, got ${report.ortVersion}`);
  }
  return `onnxruntime-web ${report.ortVersion}, numThreads=${api.env.wasm.numThreads}`;
});
mem('afterRuntime');

await check('NAFNet session creates with wasm EP', async () => {
  const bytes = new Uint8Array(fs.readFileSync(MODEL_PATH));
  const t0 = performance.now();
  session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  report.sessionCreateMs = round(performance.now() - t0, 1);
  return `sessionCreateMs=${report.sessionCreateMs}`;
});
mem('afterModelLoad');

await check('session I/O names and metadata match contract', () => {
  const inputNames = session.inputNames.slice();
  const outputNames = session.outputNames.slice();
  if (inputNames.length !== 1 || inputNames[0] !== NAFNET_MODEL.inputName) {
    throw new Error(`inputs ${JSON.stringify(inputNames)}`);
  }
  if (outputNames.length !== 1 || outputNames[0] !== NAFNET_MODEL.outputName) {
    throw new Error(`outputs ${JSON.stringify(outputNames)}`);
  }
  const inMeta = session.inputMetadata[0];
  const outMeta = session.outputMetadata[0];
  report.metadata = {
    inputNames,
    outputNames,
    inputMetadata: {
      name: inMeta.name,
      isTensor: inMeta.isTensor,
      type: inMeta.type,
      shape: inMeta.shape && inMeta.shape.slice(),
    },
    outputMetadata: {
      name: outMeta.name,
      isTensor: outMeta.isTensor,
      type: outMeta.type,
      shape: outMeta.shape && outMeta.shape.slice(),
    },
  };
  if (inMeta.type && inMeta.type !== 'float32') throw new Error(`input type ${inMeta.type}`);
  if (outMeta.type && outMeta.type !== 'float32') throw new Error(`output type ${outMeta.type}`);
  return JSON.stringify(report.metadata);
});

console.log('\nInference (aligned sizes)');
for (const [h, w] of SIZES) {
  await check(`infer ${w}×${h}`, () => runOne(session, ort, h, w, 'aligned'));
}

console.log('\nInference (external pad to ×16)');
for (const [h, w] of PADDED_SIZES) {
  await check(`infer ${w}×${h} with zero-pad`, () => runOne(session, ort, h, w, 'padded'));
}

console.log('\nPreprocess path (RGBA → NCHW → pad → crop)');
await check('RGBA uint8 path yields finite cropped output', async () => {
  const h = 37;
  const w = 51;
  const rgba = syntheticRgba(h, w);
  const nchw = rgbaToNchwFloat01(rgba, h, w);
  const prepared = prepareInferenceInput(nchw, h, w);
  const feeds = {
    [NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
  };
  const t0 = performance.now();
  const results = await session.run(feeds);
  const elapsedMs = performance.now() - t0;
  const cropped = postprocessOutput(results[NAFNET_MODEL.outputName].data, prepared);
  const outS = tensorStats(cropped);
  if (outS.nonFinite) throw new Error('non-finite');
  report.preprocessPath = {
    orig: [h, w],
    padded: prepared.dims.slice(),
    padH: prepared.padH,
    padW: prepared.padW,
    elapsedMs: round(elapsedMs, 1),
    outputMin: round(outS.min),
    outputMax: round(outS.max),
    outputMean: round(outS.mean),
  };
  return JSON.stringify(report.preprocessPath);
});

await check('nontrivial input changes under the network', () => {
  const nontrivial = report.inference.filter((e) => e.input[2] >= 32 || e.input[3] >= 32);
  if (!nontrivial.length) throw new Error('no nontrivial runs');
  const changed = nontrivial.filter((e) => !e.identicalToInput && e.maxAbsVsInput > 1e-6);
  if (!changed.length) throw new Error('all nontrivial outputs identical to input');
  return `${changed.length}/${nontrivial.length} changed (maxΔ examples ok)`;
});

mem('end');
report.verdict = failed === 0 ? 'VERIFIED_NODE' : 'NOT_VERIFIED_NODE';
report.failed = failed;

const jsonFlag = process.argv.indexOf('--json');
if (jsonFlag >= 0 && process.argv[jsonFlag + 1]) {
  const outPath = path.resolve(process.argv[jsonFlag + 1]);
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\nWrote ${outPath}`);
}

console.log(`\nNode WASM: ${failed === 0 ? 'PASS' : 'FAIL'} (${failed} failed)`);
console.log(
  `sessionCreateMs=${report.sessionCreateMs}; sample timings:`,
  report.inference.map((e) => `${e.input[3]}x${e.input[2]}=${e.elapsedMs}ms`).join(', ')
);
process.exit(failed ? 1 : 0);
