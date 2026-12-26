/**
 * Stage 6.1A Restormer performance benchmark (ORT Web 1.31.1 WASM, dedicated child).
 * Sizes: 128, 256, 384, and 512 if free memory permits.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import {
  prepareInferenceInput,
  postprocessOutput,
  syntheticNchw,
  tensorStats,
  round,
} from './restormer-wasm-lib.mjs';

const HARD_LIMIT_MS = 1200000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

if (!process.env.LUMATRACE_RESTORMER_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_RESTORMER_CHILD: '1' },
  });
  process.exit(result.status === null ? 1 : result.status);
}

const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const MODEL = path.join(root, 'vendor', 'models', 'restormer-dpdd-single', 'restormer-dpdd-single.onnx');
const OUT = path.join(root, 'docs', 'research', 'restormer-dpdd', 'perf.json');

function memSnap(label) {
  const m = process.memoryUsage();
  const mb = (n) => Math.round((n / 1048576) * 10) / 10;
  return {
    label,
    rssMB: mb(m.rss),
    heapUsedMB: mb(m.heapUsed),
    arrayBuffersMB: mb(m.arrayBuffers),
    freeMemGB: Math.round((os.freemem() / 1073741824) * 100) / 100,
  };
}

async function main() {
  const ort = await import(pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = pathToFileURL(ORT_DIR).href + '/';

  const report = {
    stage: '6.1A',
    env: {
      cpus: os.cpus().length,
      model: os.cpus()[0]?.model,
      totalMemGB: Math.round((os.totalmem() / 1073741824) * 100) / 100,
      freeMemGBStart: Math.round((os.freemem() / 1073741824) * 100) / 100,
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      ort: '1.31.1',
    },
    init: null,
    runs: [],
  };

  report.memBeforeInit = memSnap('before-init');
  const t0 = performance.now();
  const session = await ort.InferenceSession.create(fs.readFileSync(MODEL), {
    executionProviders: ['wasm'],
  });
  const initMs = performance.now() - t0;
  report.init = { wallMs: round(initMs, 1), memAfter: memSnap('after-init') };

  const sizes = [
    [128, 128],
    [256, 256],
    [384, 384],
  ];
  if (os.freemem() > 2.5 * 1073741824) {
    sizes.push([512, 512]);
  } else {
    report.skipped512 = 'freeMem < 2.5 GB — skipped for safety';
  }

  for (const [h, w] of sizes) {
    const nchw = syntheticNchw(h, w, 42);
    const prepared = prepareInferenceInput(nchw, h, w);
    const tensor = new ort.Tensor('float32', prepared.data, prepared.dims);
    const before = memSnap(`before-${h}x${w}`);
    const tInf = performance.now();
    const outMap = await session.run({ [session.inputNames[0]]: tensor });
    const inferMs = performance.now() - tInf;
    const restored = postprocessOutput(outMap[session.outputNames[0]].data, prepared);
    const st = tensorStats(restored);
    const after = memSnap(`after-${h}x${w}`);
    const row = {
      hw: [h, w],
      padH: prepared.padH,
      padW: prepared.padW,
      inferMs: round(inferMs, 1),
      totalWallMs: round(inferMs, 1),
      outMin: round(st.min, 4),
      outMax: round(st.max, 4),
      nan: st.nan,
      inf: st.inf,
      memBefore: before,
      memAfter: after,
      deltaRssMB: round(after.rssMB - before.rssMB, 1),
    };
    report.runs.push(row);
    console.log(
      `${h}x${w}: infer ${row.inferMs}ms rss ${before.rssMB}→${after.rssMB} MB free ${after.freeMemGB} GB`
    );
    if (st.nan || st.inf) throw new Error('non-finite output');
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(`wrote ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
