/**
 * Stage 6.1A — Restormer DPDD Single ONNX Runtime Web 1.31.1 WASM (Node research).
 * Does not register production Workers or touch NAFNet / Upscale.
 *
 * Usage: node scripts/restormer/verify-restormer-wasm.mjs
 */
import { spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import {
  RESTORMER_MODEL,
  ORT_ASSETS,
  syntheticNchw,
  prepareInferenceInput,
  postprocessOutput,
  tensorStats,
  round,
} from './restormer-wasm-lib.mjs';

const HARD_LIMIT_MS = 900000;
const EXPECTED_ONNX_SHA =
  '0edc3680ae2b4c8efe0c32ce1e7f60716301a29c20b98298e11e112066d5fb66';
const EXPECTED_ONNX_BYTES = 106257660;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

if (!process.env.LUMATRACE_RESTORMER_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_RESTORMER_CHILD: '1' },
  });
  if (result.error && result.error.code === 'ETIMEDOUT') {
    console.error(`\n✗ Restormer WASM verification killed after ${HARD_LIMIT_MS}ms.`);
    process.exit(1);
  }
  process.exit(result.status === null ? 1 : result.status);
}

const MODEL_PATH = path.join(root, RESTORMER_MODEL.relativePath);
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const OUT_JSON = path.join(root, 'docs', 'research', 'restormer-dpdd', 'wasm-node.json');

const report = {
  stage: '6.1A',
  environment: 'node-wasm',
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
  ortVersion: null,
  sessionCreateMs: null,
  metadata: null,
  inference: [],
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
    report.checks.push({ name, ok: true, ms, detail: detail || null });
    console.log(`  ✓ ${name} (${ms}ms)${detail ? ' — ' + summarize(detail) : ''}`);
  } catch (err) {
    failed += 1;
    const ms = Math.round(performance.now() - started);
    report.checks.push({ name, ok: false, ms, error: String(err && err.message ? err.message : err) });
    console.log(`  ✗ ${name} (${ms}ms) — ${err && err.message ? err.message : err}`);
  }
}

function summarize(detail) {
  if (typeof detail === 'string') return detail;
  try {
    return JSON.stringify(detail);
  } catch {
    return String(detail);
  }
}

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

async function main() {
  console.log('LumaTrace Stage 6.1A — Restormer DPDD Single WASM (Node, ORT Web 1.31.1)\n');
  mem('start');

  await check('vendored ONNX SHA-256', () => {
    if (!fs.existsSync(MODEL_PATH)) throw new Error('missing ONNX');
    const bytes = fs.statSync(MODEL_PATH).size;
    const sha = sha256File(MODEL_PATH);
    if (bytes !== EXPECTED_ONNX_BYTES) throw new Error(`bytes ${bytes}`);
    if (sha !== EXPECTED_ONNX_SHA) throw new Error(`sha ${sha}`);
    return { bytes, sha256: sha };
  });

  await check('vendored ORT Web assets', () => {
    for (const [rel, expect] of Object.entries(ORT_ASSETS)) {
      if (rel === 'version') continue;
      const p = path.join(root, rel);
      const sha = sha256File(p);
      if (sha !== expect) throw new Error(`${rel} sha mismatch`);
    }
    return { ort: ORT_ASSETS.version };
  });

  const ort = await import(pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = pathToFileURL(ORT_DIR).href + '/';
  report.ortVersion = ort.env?.versions?.web || ort.version || ORT_ASSETS.version;

  await check('ONNX Runtime Web 1.31.1 loads from vendor/onnxruntime', () => ({
    ortVersion: report.ortVersion,
    numThreads: 1,
  }));

  let session;
  await check('Restormer session creates with wasm EP', async () => {
    const t0 = performance.now();
    const buf = fs.readFileSync(MODEL_PATH);
    session = await ort.InferenceSession.create(buf, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    report.sessionCreateMs = round(performance.now() - t0, 1);
    mem('afterSession');
    return { sessionCreateMs: report.sessionCreateMs };
  });

  await check('session I/O names and metadata', () => {
    const input = session.inputNames[0];
    const output = session.outputNames[0];
    const meta = {
      inputNames: session.inputNames,
      outputNames: session.outputNames,
      inputMetadata: session.inputMetadata?.[input] || null,
      outputMetadata: session.outputMetadata?.[output] || null,
    };
    report.metadata = meta;
    if (input !== 'input' || output !== 'output') throw new Error('unexpected I/O names');
    return meta;
  });

  const sizes = [
    [128, 128],
    [256, 256],
    [384, 384],
    [100, 80],
    [63, 63],
  ];

  for (const [h, w] of sizes) {
    await check(`infer ${h}×${w}`, async () => {
      const nchw = syntheticNchw(h, w, h * 1000 + w);
      const prepared = prepareInferenceInput(nchw, h, w);
      const tensor = new ort.Tensor('float32', prepared.data, prepared.dims);
      const t0 = performance.now();
      const feeds = { [session.inputNames[0]]: tensor };
      const outMap = await session.run(feeds);
      const inferMs = performance.now() - t0;
      const raw = outMap[session.outputNames[0]].data;
      const restored = postprocessOutput(raw, prepared);
      const st = tensorStats(restored);
      if (st.nan || st.inf) throw new Error(`non-finite nan=${st.nan} inf=${st.inf}`);
      if (restored.length !== 3 * h * w) throw new Error('bad crop length');
      const row = {
        hw: [h, w],
        padH: prepared.padH,
        padW: prepared.padW,
        inferMs: round(inferMs, 1),
        outMin: round(st.min, 4),
        outMax: round(st.max, 4),
        outMean: round(st.mean, 4),
      };
      report.inference.push(row);
      mem(`after_${h}x${w}`);
      return row;
    });
  }

  report.verdict = failed === 0 ? 'PASS' : 'FAIL';
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2));
  console.log(`\nNode WASM: ${report.verdict} (${failed} failed)`);
  console.log(`sessionCreateMs=${report.sessionCreateMs}; wrote ${OUT_JSON}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
