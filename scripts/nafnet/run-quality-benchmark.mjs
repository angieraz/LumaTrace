/**
 * Stage 5.2C — NAFNet quality benchmark (ORT Web 1.31.1 WASM).
 * Reads docs/research/nafnet-quality/manifest.json, runs real inference, writes results.
 *
 * Usage: node scripts/nafnet/run-quality-benchmark.mjs
 */
import { spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import {
  NAFNET_MODEL,
  prepareInferenceInput,
  postprocessOutput,
} from './nafnet-wasm-lib.mjs';
import {
  psnrRGB,
  ssimRGB,
  analyzeRawOutput,
  nchwToHwc,
  hwcToNchw,
  clamp01,
  hwcToUint8,
} from './metrics.mjs';
import { encodePngRgb } from './png-encode.mjs';

const HARD_LIMIT_MS = 1200000; // 20 min — many 256² + a few 512²
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(root, 'docs', 'research', 'nafnet-quality');

if (!process.env.LUMATRACE_NAFNET_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_NAFNET_CHILD: '1' },
  });
  if (result.error && result.error.code === 'ETIMEDOUT') {
    console.error(`\n✗ Quality benchmark killed after ${HARD_LIMIT_MS}ms.`);
    process.exit(1);
  }
  process.exit(result.status === null ? 1 : result.status);
}

function readF32(rel) {
  const buf = fs.readFileSync(path.join(OUT, rel));
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

function mean(arr) {
  if (!arr.length) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function round(n, d = 4) {
  if (n == null || !Number.isFinite(n)) return n;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

async function main() {
  const manifestPath = path.join(OUT, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.error('Missing manifest — run prepare-quality-dataset.py first');
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const modelPath = path.join(root, NAFNET_MODEL.relativePath);
  const bytes = fs.readFileSync(modelPath);
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  if (sha !== NAFNET_MODEL.sha256) {
    throw new Error(`Model SHA mismatch: ${sha}`);
  }

  const ortDir = path.join(root, 'vendor', 'onnxruntime');
  const mod = await import(pathToFileURL(path.join(ortDir, 'ort.wasm.min.mjs')).href);
  const ort = mod.InferenceSession ? mod : mod.default;
  ort.env.wasm.wasmPaths = pathToFileURL(ortDir).href + '/';
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const ortVersion = ort.env.versions && ort.env.versions.web;
  if (ortVersion !== '1.31.1') throw new Error(`Expected ORT 1.31.1, got ${ortVersion}`);

  console.log('Creating NAFNet WASM session…');
  const tSession0 = performance.now();
  const session = await ort.InferenceSession.create(new Uint8Array(bytes), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  const sessionCreateMs = performance.now() - tSession0;
  console.log(`sessionCreateMs=${sessionCreateMs.toFixed(1)} ORT=${ortVersion}`);

  fs.mkdirSync(path.join(OUT, 'restored'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'real_restored'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'meta'), { recursive: true });

  const results = [];
  const clampingSamples = [];
  const perf = [];

  // Quality set: all with reference except skip huge perf_512 for quality loop separately
  const qualityEntries = manifest.entries.filter(
    (e) => e.kind !== 'perf' && (e.has_reference || e.kind === 'real_noref')
  );
  // Cap quality runs if enormous — expect ~60-100 entries at 256²
  console.log(`Quality entries: ${qualityEntries.length}`);

  let idx = 0;
  for (const entry of qualityEntries) {
    idx += 1;
    const h = entry.height;
    const w = entry.width;
    const inputRel = entry.has_reference ? entry.blurred_f32 : entry.input_f32;
    const inputHwc = readF32(inputRel);
    if (inputHwc.length !== h * w * 3) {
      throw new Error(`${entry.id}: bad input length`);
    }

    const tPre0 = performance.now();
    const nchw = hwcToNchw(inputHwc, h, w);
    const prepared = prepareInferenceInput(nchw, h, w);
    const preprocessMs = performance.now() - tPre0;

    const feeds = {
      [NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
    };
    const tInf0 = performance.now();
    const outMap = await session.run(feeds);
    const inferenceMs = performance.now() - tInf0;

    const tPost0 = performance.now();
    const rawPadded = outMap[NAFNET_MODEL.outputName].data;
    const rawNchw = postprocessOutput(rawPadded, prepared);
    const rawAnalysis = analyzeRawOutput(rawNchw, h, w);
    const rawHwc = nchwToHwc(rawNchw, h, w);
    const clampedHwc = clamp01(rawHwc);
    const u8 = hwcToUint8(clampedHwc);
    const postprocessMs = performance.now() - tPost0;

    const pngPath = entry.has_reference
      ? path.join(OUT, 'restored', `${entry.id}.png`)
      : path.join(OUT, 'real_restored', `${entry.id}.png`);
    fs.writeFileSync(pngPath, encodePngRgb(u8, w, h));

    // Also save raw-stats sidecar for a subset
    if (idx <= 12 || entry.kind === 'real_noref' || entry.category === 'text') {
      clampingSamples.push({ id: entry.id, kind: entry.kind, ...rawAnalysis });
    }

    const row = {
      id: entry.id,
      kind: entry.kind,
      category: entry.category,
      degradation: entry.degradation || null,
      size: [h, w],
      padH: prepared.padH,
      padW: prepared.padW,
      timings: {
        preprocessMs: round(preprocessMs, 2),
        inferenceMs: round(inferenceMs, 2),
        postprocessMs: round(postprocessMs, 2),
      },
      clamping: {
        nan: rawAnalysis.nan,
        inf: rawAnalysis.posInf + rawAnalysis.negInf,
        below0: rawAnalysis.below0,
        above1: rawAnalysis.above1,
        clipPct: round(rawAnalysis.clipPct, 4),
        min: round(rawAnalysis.min, 6),
        max: round(rawAnalysis.max, 6),
      },
      restored_png: path.relative(OUT, pngPath).replace(/\\/g, '/'),
    };

    if (entry.has_reference) {
      const cleanHwc = readF32(entry.clean_f32);
      const blurHwc = inputHwc;
      const psnrIn = psnrRGB(blurHwc, cleanHwc, h, w);
      const psnrOut = psnrRGB(clampedHwc, cleanHwc, h, w);
      const ssimIn = ssimRGB(blurHwc, cleanHwc, h, w);
      const ssimOut = ssimRGB(clampedHwc, cleanHwc, h, w);
      row.metrics = {
        psnr_blur_vs_clean: round(psnrIn, 4),
        psnr_restored_vs_clean: round(psnrOut, 4),
        psnr_delta: round(psnrOut - psnrIn, 4),
        ssim_blur_vs_clean: round(ssimIn, 6),
        ssim_restored_vs_clean: round(ssimOut, 6),
        ssim_delta: round(ssimOut - ssimIn, 6),
      };
      console.log(
        `[${idx}/${qualityEntries.length}] ${entry.id}  PSNR ${psnrIn.toFixed(2)}→${psnrOut.toFixed(2)} (Δ${(psnrOut - psnrIn).toFixed(2)})  SSIM ${ssimIn.toFixed(4)}→${ssimOut.toFixed(4)}  ${inferenceMs.toFixed(0)}ms`
      );
    } else {
      row.metrics = null;
      row.notes = 'No reference — visual inspection only';
      console.log(
        `[${idx}/${qualityEntries.length}] ${entry.id}  (no-ref) clip%=${rawAnalysis.clipPct.toFixed(2)}  ${inferenceMs.toFixed(0)}ms`
      );
    }
    results.push(row);
  }

  // Dedicated performance runs
  console.log('\nPerformance samples…');
  for (const side of [128, 256, 512]) {
    const entry = manifest.entries.find((e) => e.id === `perf_${side}`);
    if (!entry) continue;
    const h = entry.height;
    const w = entry.width;
    const inputHwc = readF32(entry.blurred_f32);
    const nchw = hwcToNchw(inputHwc, h, w);
    const prepared = prepareInferenceInput(nchw, h, w);
    // warmup once for 128
    if (side === 128) {
      await session.run({
        [NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
      });
    }
    const times = [];
    const runs = side === 512 ? 1 : 2;
    for (let r = 0; r < runs; r += 1) {
      const t0 = performance.now();
      await session.run({
        [NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
      });
      times.push(performance.now() - t0);
    }
    const prep0 = performance.now();
    hwcToNchw(inputHwc, h, w);
    prepareInferenceInput(nchw, h, w);
    const prepMs = performance.now() - prep0;
    perf.push({
      size: side,
      inferenceMs: times.map((t) => round(t, 1)),
      inferenceMeanMs: round(mean(times), 1),
      preprocessSampleMs: round(prepMs, 2),
      note: side === 512 ? 'single run (memory/time budget)' : 'mean of 2 runs after warmup where applicable',
    });
    console.log(`  ${side}×${side}: infer mean ${mean(times).toFixed(1)}ms`);
  }

  // Aggregations
  const withMetrics = results.filter((r) => r.metrics);
  function agg(filterFn) {
    const rows = withMetrics.filter(filterFn);
    if (!rows.length) return null;
    return {
      n: rows.length,
      mean_psnr_delta: round(mean(rows.map((r) => r.metrics.psnr_delta)), 4),
      mean_ssim_delta: round(mean(rows.map((r) => r.metrics.ssim_delta)), 6),
      mean_psnr_out: round(mean(rows.map((r) => r.metrics.psnr_restored_vs_clean)), 4),
      mean_ssim_out: round(mean(rows.map((r) => r.metrics.ssim_restored_vs_clean)), 6),
      improved_psnr: rows.filter((r) => r.metrics.psnr_delta > 0).length,
      improved_ssim: rows.filter((r) => r.metrics.ssim_delta > 0).length,
      worsened_psnr: rows.filter((r) => r.metrics.psnr_delta < -0.1).length,
      worsened_ssim: rows.filter((r) => r.metrics.ssim_delta < -0.005).length,
    };
  }

  const summary = {
    all: agg(() => true),
    by_degradation: {
      motion: agg((r) => r.degradation && r.degradation.type === 'motion'),
      gaussian: agg((r) => r.degradation && r.degradation.type === 'gaussian'),
      defocus: agg((r) => r.degradation && r.degradation.type === 'defocus'),
    },
    by_category: {},
  };
  const cats = [...new Set(withMetrics.map((r) => r.category))];
  for (const c of cats) summary.by_category[c] = agg((r) => r.category === c);

  const report = {
    stage: '5.2C',
    created: new Date().toISOString(),
    ortVersion,
    modelSha256: sha,
    sessionCreateMs: round(sessionCreateMs, 1),
    paddingStrategy: 'constant-zero right/bottom to ×16',
    clampPolicy: 'min(max(v,0),1) then round*255 for uint8 PNG',
    summary,
    performance: perf,
    clampingSamples,
    results,
  };
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ summary, performance: perf }, null, 2));
  console.log('\nWrote results.json');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
