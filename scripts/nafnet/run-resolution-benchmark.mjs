/**
 * Stage 5.5D — NAFNet-GoPro-w32 full-frame resolution / performance benchmark.
 * Isolated research Worker (elevated size cap). Does NOT change production 384×384 limit,
 * UI, Engine, gates, weights, or AI Upscale.
 *
 * Usage: node scripts/nafnet/run-resolution-benchmark.mjs
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import { Worker } from 'worker_threads';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HARD_LIMIT_MS = 1800000; // 30 min hard kill for the whole suite
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = path.join(root, 'docs', 'research', 'nafnet-resolution');
const RESULTS_JSON = path.join(OUT_DIR, 'results.json');

if (!process.env.LUMATRACE_NAFNET_CHILD) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_NAFNET_CHILD: '1' },
  });
  if (result.error && result.error.code === 'ETIMEDOUT') {
    console.error(`\n✗ Resolution benchmark killed after hard limit of ${HARD_LIMIT_MS}ms.`);
    process.exit(1);
  }
  process.exit(result.status === null ? 1 : result.status);
}

const require = createRequire(import.meta.url);
require(path.join(root, 'core', 'image-frame.js'));
require(path.join(root, 'core', 'result.js'));
require(path.join(root, 'core', 'quality', 'nafnet-quality-gates.js'));
const NA = require(path.join(root, 'core', 'adapters', 'nafnet-deblur-adapter.js'));
require(path.join(root, 'core', 'workers', 'nafnet-worker-core.js'));
const CLIENT = require(path.join(root, 'core', 'workers', 'nafnet-deblur-client.js'));
const LT = globalThis.LumaTrace;

const ENTRY_URL = pathToFileURL(
  path.join(root, 'scripts', 'nafnet', 'experimental', 'node-nafnet-research-worker.mjs')
);
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const MODEL_PATH = path.join(root, 'vendor', 'models', 'nafnet-gopro-w32', 'nafnet-gopro-w32.onnx');
const QUALITY = path.join(root, 'docs', 'research', 'nafnet-quality');
const RESEARCH_MAX = 1024 * 1024;
const INIT = {
  ortModuleUrl: pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href,
  wasmPaths: pathToFileURL(ORT_DIR).href + '/',
  modelUrl: pathToFileURL(MODEL_PATH).href,
};

const SQUARE_SIZES = [256, 384, 512, 640, 768, 1024];
const ASPECT_SIZES = [
  [640, 480],
  [800, 600],
  [1024, 768],
];

const envInfo = {
  cpus: os.cpus().length,
  model: (os.cpus()[0] && os.cpus()[0].model || '').trim(),
  totalMemGB: Math.round((os.totalmem() / 1e9) * 100) / 100,
  freeMemGBStart: Math.round((os.freemem() / 1e9) * 100) / 100,
  platform: os.platform(),
  arch: os.arch(),
  node: process.version,
  date: new Date().toISOString(),
  ort: '1.31.1',
  modelId: NA.NAFNET_MODEL.id,
  modelSha256: NA.NAFNET_MODEL.sha256,
  productionHardMaxPixels: NA.NAFNET_HARD_MAX_INPUT_PIXELS,
  researchMaxPixels: RESEARCH_MAX,
};

fs.mkdirSync(OUT_DIR, { recursive: true });

const liveWorkers = new Set();
const clients = [];
const results = {
  env: envInfo,
  init: null,
  square: [],
  aspect: [],
  qualityNative: [],
  oddAndRgba: [],
  stoppedEarly: null,
  recommendation: null,
};

function memSnapshot(label) {
  const m = process.memoryUsage();
  const mb = (n) => Math.round((n / 1048576) * 10) / 10;
  return {
    label,
    rssMB: mb(m.rss),
    heapUsedMB: mb(m.heapUsed),
    externalMB: mb(m.external),
    arrayBuffersMB: mb(m.arrayBuffers),
    freeMemGB: Math.round((os.freemem() / 1e9) * 100) / 100,
  };
}

function nodeWorkerFactory() {
  return (handlers) => {
    const w = new Worker(ENTRY_URL, {
      workerData: { researchMaxPixels: RESEARCH_MAX },
    });
    liveWorkers.add(w);
    w.on('message', handlers.onMessage);
    w.on('error', handlers.onError);
    w.on('exit', (code) => {
      liveWorkers.delete(w);
      handlers.onExit(code);
    });
    return {
      postMessage: (m, t) => w.postMessage(m, t),
      terminate: () => void w.terminate(),
    };
  };
}

function makeClient() {
  const c = LT.createNafnetDeblurWorkerClient({
    createWorker: nodeWorkerFactory(),
    init: INIT,
    initTimeoutMs: 180000,
    requestTimeoutMs: 900000, // client-side wall clock; inference option uses ≤600s below
  });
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

/** Photo-like RGB with mild horizontal motion smear — generated at exact target size (not upscaled). */
function makeMotionLikeFrame(w, h, seed = 11, alpha = 255) {
  const rnd = lcg(seed);
  const sharp = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const n = (rnd() - 0.5) * 14;
      const edge = (x * 3 + y * 2) % 89 < 28 ? 55 : 0;
      sharp[p] = Math.max(0, Math.min(255, 105 + 75 * Math.sin(x / 17) * Math.cos(y / 19) + edge + n));
      sharp[p + 1] = Math.max(0, Math.min(255, 95 + 55 * Math.sin((x + y) / 29) + (((x >> 4) ^ (y >> 4)) & 1) * 28 + n));
      sharp[p + 2] = Math.max(0, Math.min(255, 135 + 65 * Math.cos(x / 37 - y / 23) - edge * 0.5 + n));
      sharp[p + 3] = typeof alpha === 'function' ? alpha(x, y) : alpha;
    }
  }
  const radius = Math.max(2, Math.round(Math.min(w, h) / 80));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const xx = Math.min(w - 1, Math.max(0, x + k));
        const s = (y * w + xx) * 4;
        r += sharp[s];
        g += sharp[s + 1];
        b += sharp[s + 2];
        n += 1;
      }
      const p = (y * w + x) * 4;
      data[p] = r / n;
      data[p + 1] = g / n;
      data[p + 2] = b / n;
      data[p + 3] = sharp[p + 3];
    }
  }
  return LT.createFrameFromBuffer(w, h, data);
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
  return LT.createFrameFromBuffer(w, h, rgba);
}

function validateOutput(result, w, h, sourceFrame) {
  const notes = [];
  let valid = true;
  if (!result) {
    return { valid: false, notes: ['no result'] };
  }
  if (result.ok) {
    if (!result.image || result.image.width !== w || result.image.height !== h) {
      valid = false;
      notes.push(`dim mismatch got ${result.image && result.image.width}x${result.image && result.image.height}`);
    } else if (result.image.data.length !== w * h * 4) {
      valid = false;
      notes.push('RGBA length mismatch');
    } else {
      notes.push('dims_ok');
      // Alpha byte-exact for opaque sources
      let alphaOk = true;
      for (let i = 0; i < w * h; i += 1) {
        if (result.image.data[i * 4 + 3] !== sourceFrame.data[i * 4 + 3]) {
          alphaOk = false;
          break;
        }
      }
      notes.push(alphaOk ? 'alpha_ok' : 'alpha_mismatch');
      if (!alphaOk) valid = false;
    }
  } else {
    notes.push('ok=false code=' + ((result.errors && result.errors[0] && result.errors[0].code) || '?'));
    if (result.image != null) {
      valid = false;
      notes.push('rejected_but_image_present');
    } else {
      notes.push('image_null_ok');
    }
  }
  const gates = result.meta && result.meta.qualityGates;
  if (gates) {
    notes.push('gate=' + gates.decision);
    if (result.meta.finiteOk === false) {
      valid = false;
      notes.push('non_finite');
    }
  }
  return { valid, notes };
}

function shouldStop(memAfter, err) {
  if (err && /OOM|out of memory|ENOMEM|heap|WASM|abort|WORKER_CRASHED|WORKER_EXITED/i.test(String(err.message || err))) {
    return 'worker_or_memory_failure: ' + (err.message || err);
  }
  if (memAfter && memAfter.freeMemGB < 0.4) {
    return 'system free RAM < 0.4 GB';
  }
  if (memAfter && memAfter.rssMB > envInfo.totalMemGB * 1024 * 0.85) {
    return 'parent RSS exceeds ~85% of total RAM';
  }
  return null;
}

async function runCase(client, name, frame, category) {
  const w = frame.width;
  const h = frame.height;
  const before = memSnapshot('before:' + name);
  const sourceCopy = new Uint8ClampedArray(frame.data);
  const estimate = NA.estimateNafnetMemory(w, h);
  const t0 = performance.now();
  let result;
  let error = null;
  try {
    result = await client.deblur(frame, {
      transferInput: false,
      maxInputPixels: RESEARCH_MAX,
      timeoutMs: 600000,
    });
  } catch (err) {
    error = err;
  }
  const totalMs = performance.now() - t0;
  const after = memSnapshot('after:' + name);

  // Source immutability
  let sourceIntact = sourceCopy.length === frame.data.length;
  if (sourceIntact) {
    for (let i = 0; i < sourceCopy.length; i += 1) {
      if (sourceCopy[i] !== frame.data[i]) {
        sourceIntact = false;
        break;
      }
    }
  }

  const validation = result
    ? validateOutput(result, w, h, frame)
    : { valid: false, notes: ['threw:' + (error && error.code)] };

  const row = {
    name,
    category,
    width: w,
    height: h,
    pixels: w * h,
    ok: !!(result && result.ok),
    errorCode: (error && error.code) || (result && result.errors && result.errors[0] && result.errors[0].code) || null,
    gateDecision: (result && result.meta && result.meta.qualityGates && result.meta.qualityGates.decision) || null,
    clipPct: result && result.meta && result.meta.clipping ? result.meta.clipping.clipPct : null,
    maxAbs: result && result.meta && result.meta.clipping ? result.meta.clipping.maxAbs : null,
    preprocessMs: result && result.meta ? result.meta.preprocessMs : null,
    inferenceMs: result && result.meta ? result.meta.inferenceMs : null,
    postprocessMs: result && result.meta ? result.meta.postprocessMs : null,
    durationMsMeta: result && result.meta ? result.meta.durationMs : null,
    totalWallMs: Math.round(totalMs * 10) / 10,
    padding: result && result.meta ? result.meta.padding : null,
    estimateMB: Math.round((estimate.totalBytes / 1048576) * 10) / 10,
    memBefore: before,
    memAfter: after,
    deltaRssMB: Math.round((after.rssMB - before.rssMB) * 10) / 10,
    sourceIntact,
    validation,
    workerStable: !error || (error.code !== 'WORKER_CRASHED' && error.code !== 'WORKER_EXITED'),
  };

  const stop = shouldStop(after, error);
  return { row, stop, error };
}

function logRow(row) {
  const status = row.ok ? 'ACCEPT' : row.errorCode || 'FAIL';
  const infer = row.inferenceMs != null ? Math.round(row.inferenceMs) + 'ms' : '—';
  console.log(
    `  ${row.width}×${row.height}  ${status.padEnd(22)} infer=${infer.padStart(7)} wall=${Math.round(row.totalWallMs)}ms  rssΔ=${row.deltaRssMB}MB  free=${row.memAfter.freeMemGB}GB  gate=${row.gateDecision || '—'}  clip%=${row.clipPct != null ? row.clipPct.toFixed(2) : '—'}`
  );
}

console.log('LumaTrace Stage 5.5D — NAFNet resolution benchmark (research Worker)\n');
console.log('Environment:', JSON.stringify(envInfo, null, 2));
console.log('\nProduction HARD_MAX remains', NA.NAFNET_HARD_MAX_INPUT_PIXELS, 'px; research cap', RESEARCH_MAX);

const client = makeClient();

console.log('\n=== INIT (session load) ===');
{
  const before = memSnapshot('before-init');
  const t0 = performance.now();
  const info = await client.ensureReady();
  const wall = performance.now() - t0;
  const after = memSnapshot('after-init');
  results.init = {
    wallMs: Math.round(wall * 10) / 10,
    sessionCreateMs: info && info.sessionCreateMs,
    sha256: info && info.sha256,
    memBefore: before,
    memAfter: after,
    deltaRssMB: Math.round((after.rssMB - before.rssMB) * 10) / 10,
  };
  console.log(
    `  init wall=${results.init.wallMs}ms sessionCreate=${results.init.sessionCreateMs}ms rssΔ=${results.init.deltaRssMB}MB`
  );
}

console.log('\n=== Square ladder (synthetic motion-like, sequential) ===');
for (const side of SQUARE_SIZES) {
  if (side === 1024) {
    const free = os.freemem() / 1e9;
    if (free < 1.2) {
      console.log(`  skip 1024×1024 — free RAM ${free.toFixed(2)} GB < 1.2 GB safety floor`);
      results.square.push({
        name: 'synth_motion_1024',
        skipped: true,
        reason: 'insufficient free RAM',
        freeMemGB: Math.round(free * 100) / 100,
      });
      continue;
    }
  }
  const frame = makeMotionLikeFrame(side, side, 17 + side);
  const { row, stop, error } = await runCase(client, `synth_motion_${side}`, frame, 'square');
  results.square.push(row);
  logRow(row);
  if (stop || (error && !row.workerStable)) {
    results.stoppedEarly = stop || String(error && error.message);
    console.log('  STOP:', results.stoppedEarly);
    break;
  }
  // Gentle GC hint between large sizes
  if (global.gc) global.gc();
  await new Promise((r) => setTimeout(r, 250));
}

if (!results.stoppedEarly) {
  console.log('\n=== Realistic aspect ratios (synthetic) ===');
  for (const [w, h] of ASPECT_SIZES) {
    const free = os.freemem() / 1e9;
    if (w * h > 640 * 480 && free < 1.0) {
      console.log(`  skip ${w}×${h} — free RAM ${free.toFixed(2)} GB`);
      results.aspect.push({ name: `synth_${w}x${h}`, skipped: true, reason: 'low free RAM', freeMemGB: free });
      continue;
    }
    const frame = makeMotionLikeFrame(w, h, 31 + w);
    const { row, stop, error } = await runCase(client, `synth_${w}x${h}`, frame, 'aspect');
    results.aspect.push(row);
    logRow(row);
    if (stop || (error && !row.workerStable)) {
      results.stoppedEarly = stop || String(error && error.message);
      console.log('  STOP:', results.stoppedEarly);
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

if (!results.stoppedEarly) {
  console.log('\n=== Native 256 quality fixtures (no resize) ===');
  const nativeCases = [
    { id: 'realish_img104_shake', f32: 'blurred/realish_img104_shake.f32', w: 256, h: 256, expect: 'accept' },
    { id: 'photo_img1_motion', f32: 'blurred/photo_img1_motion.f32', w: 256, h: 256, expect: 'accept' },
    { id: 'real_img0_as_is', f32: 'real_inputs/real_img0_as_is.f32', w: 256, h: 256, expect: 'reject' },
    { id: 'real_img13_as_is', f32: 'real_inputs/real_img13_as_is.f32', w: 256, h: 256, expect: 'reject' },
  ];
  // perf_512 if present — native large fixture
  if (fs.existsSync(path.join(QUALITY, 'blurred/perf_512.f32'))) {
    nativeCases.push({ id: 'perf_512', f32: 'blurred/perf_512.f32', w: 512, h: 512, expect: 'any' });
  }
  for (const c of nativeCases) {
    if (!fs.existsSync(path.join(QUALITY, c.f32))) {
      results.qualityNative.push({ name: c.id, skipped: true, reason: 'missing fixture' });
      continue;
    }
    const frame = f32ToFrame(c.f32, c.w, c.h);
    const { row, stop, error } = await runCase(client, c.id, frame, 'quality-native');
    row.expect = c.expect;
    if (c.expect === 'accept') row.expectMet = row.ok === true;
    else if (c.expect === 'reject') row.expectMet = row.ok === false && row.errorCode === 'NAFNET_QUALITY_REJECTED';
    else row.expectMet = true;
    results.qualityNative.push(row);
    logRow(row);
    console.log(`    expect=${c.expect} met=${row.expectMet}`);
    if (stop || (error && !row.workerStable)) {
      results.stoppedEarly = stop || String(error && error.message);
      console.log('  STOP:', results.stoppedEarly);
      break;
    }
  }
}

if (!results.stoppedEarly) {
  console.log('\n=== Odd dimensions + RGBA ===');
  const oddCases = [
    { name: 'odd_255x255', w: 255, h: 255, alpha: 255 },
    { name: 'odd_320x241', w: 320, h: 241, alpha: 255 },
    { name: 'odd_384x384_ref', w: 384, h: 384, alpha: 255 },
    {
      name: 'rgba_128x96_var_alpha',
      w: 128,
      h: 96,
      alpha: (x, y) => (x < 32 ? 0 : x > 96 ? 255 : 128),
    },
  ];
  for (const c of oddCases) {
    const frame = makeMotionLikeFrame(c.w, c.h, 41, c.alpha);
    const { row, stop, error } = await runCase(client, c.name, frame, 'odd-rgba');
    results.oddAndRgba.push(row);
    logRow(row);
    if (stop || (error && !row.workerStable)) {
      results.stoppedEarly = stop || String(error && error.message);
      console.log('  STOP:', results.stoppedEarly);
      break;
    }
  }
}

// Derive recommendation
function largestReliable(rows) {
  let best = null;
  for (const r of rows) {
    if (r.skipped) continue;
    if (r.ok && r.validation && r.validation.valid && r.workerStable && r.sourceIntact) {
      best = r;
    } else if (!r.ok && r.errorCode && r.errorCode !== 'NAFNET_QUALITY_REJECTED') {
      break;
    } else if (!r.ok && r.errorCode === 'NAFNET_QUALITY_REJECTED') {
      // gate reject on synthetic still means the size ran — count as size-capable if worker stable
      if (r.workerStable && r.sourceIntact && r.validation && r.validation.valid) best = r;
    } else {
      break;
    }
  }
  return best;
}

const reliableSquare = largestReliable(results.square);
const reliableAspect = largestReliable(results.aspect);
const nativeOk = results.qualityNative.filter((r) => r.expectMet !== false && !r.skipped);

results.recommendation = {
  largestReliableSquare: reliableSquare
    ? { width: reliableSquare.width, height: reliableSquare.height, inferenceMs: reliableSquare.inferenceMs, wallMs: reliableSquare.totalWallMs }
    : null,
  largestReliableAspect: reliableAspect
    ? { width: reliableAspect.width, height: reliableAspect.height, inferenceMs: reliableAspect.inferenceMs, wallMs: reliableAspect.totalWallMs }
    : null,
  productionLimitSuggestion: null,
  notes: [],
};

// Conservative production suggestion: require square success with acceptable UX budget
const UX_SOFT_MS = 45000;
const UX_HARD_MS = 120000;
if (reliableSquare) {
  const infer = reliableSquare.inferenceMs || reliableSquare.totalWallMs;
  if (reliableSquare.width >= 512 && infer <= UX_HARD_MS) {
    results.recommendation.productionLimitSuggestion = {
      maxSide: 512,
      maxPixels: 512 * 512,
      rationale: '512² full-frame completed stably on this host within hard UX budget',
    };
  } else if (reliableSquare.width >= 384) {
    results.recommendation.productionLimitSuggestion = {
      maxSide: 384,
      maxPixels: 384 * 384,
      rationale: 'Keep current production hard max; larger sizes are research-only or too slow/risky on this host',
    };
  } else {
    results.recommendation.productionLimitSuggestion = {
      maxSide: 256,
      maxPixels: 256 * 256,
      rationale: 'Only ≤256² remained reliably within measured stability on this run',
    };
  }
  if (infer > UX_SOFT_MS) {
    results.recommendation.notes.push(
      `Inference at ${reliableSquare.width}² took ~${Math.round(infer)}ms (>${UX_SOFT_MS}ms soft UX budget).`
    );
  }
}
results.recommendation.notes.push(
  'Do not enable tiling (SCA/GAP). Any limit raise must keep quality gates unchanged.'
);
results.recommendation.nativeQualitySummary = {
  cases: nativeOk.length,
  total: results.qualityNative.filter((r) => !r.skipped).length,
  allExpectationsMet: results.qualityNative.filter((r) => !r.skipped).every((r) => r.expectMet),
};

fs.writeFileSync(RESULTS_JSON, JSON.stringify(results, null, 2));
console.log('\nWrote', RESULTS_JSON);

for (const c of clients) {
  try {
    c.dispose();
  } catch (e) {
    /* ignore */
  }
}
await new Promise((r) => setTimeout(r, 200));
console.log('Live workers remaining:', liveWorkers.size);
console.log('\nBenchmark complete. stoppedEarly=', results.stoppedEarly);
console.log('Suggested production limit:', JSON.stringify(results.recommendation.productionLimitSuggestion));
