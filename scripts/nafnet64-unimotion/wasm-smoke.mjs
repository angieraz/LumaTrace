/**
 * Isolated ORT Web 1.31.1 WASM smoke for UniMotionDeblur NAFNet-64 ONNX.
 * Does not touch production Workers/adapters.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..', '..');
const modelPath = join(root, 'docs/research/nafnet64-unimotion/nafnet64-unimotion-plain.onnx');
const outPath = join(root, 'docs/research/nafnet64-unimotion/wasm-smoke.json');
const EXPECTED =
  '763a6f9d988fa7e6e1ca873db452aae830771fee88bd8f650c39120e75611c75';

function padAmount(size, padder = 16) {
  return (padder - (size % padder)) % padder;
}

function padNchw(data, h, w) {
  const padH = padAmount(h);
  const padW = padAmount(w);
  if (!padH && !padW) return { data, dims: [1, 3, h, w], padH: 0, padW: 0, origH: h, origW: w };
  const outH = h + padH;
  const outW = w + padW;
  const out = new Float32Array(3 * outH * outW);
  for (let c = 0; c < 3; c += 1) {
    for (let y = 0; y < h; y += 1) {
      out.set(
        data.subarray(c * h * w + y * w, c * h * w + y * w + w),
        c * outH * outW + y * outW,
      );
    }
  }
  return { data: out, dims: [1, 3, outH, outW], padH, padW, origH: h, origW: w };
}

function cropNchw(data, paddedH, paddedW, origH, origW) {
  if (paddedH === origH && paddedW === origW) return data;
  const out = new Float32Array(3 * origH * origW);
  for (let c = 0; c < 3; c += 1) {
    for (let y = 0; y < origH; y += 1) {
      out.set(
        data.subarray(c * paddedH * paddedW + y * paddedW, c * paddedH * paddedW + y * paddedW + origW),
        c * origH * origW + y * origW,
      );
    }
  }
  return out;
}

function rssMb() {
  return Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
}

const bytes = readFileSync(modelPath);
const sha = createHash('sha256').update(bytes).digest('hex');
if (sha !== EXPECTED) throw new Error(`SHA mismatch ${sha}`);

const ortMod = await import(pathToFileURL(join(root, 'vendor/onnxruntime/ort.wasm.min.mjs')).href);
const ort = ortMod.default ?? ortMod;
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;
ort.env.wasm.wasmPaths = pathToFileURL(join(root, 'vendor/onnxruntime/')).href + '/';

const memBeforeLoad = rssMb();
const t0 = performance.now();
const session = await ort.InferenceSession.create(bytes, {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
});
const loadMs = Math.round(performance.now() - t0);
const memAfterLoad = rssMb();

const results = {
  sha256: sha,
  byteLength: bytes.length,
  loadMs,
  rssMbBeforeLoad: memBeforeLoad,
  rssMbAfterLoad: memAfterLoad,
  inputs: session.inputNames,
  outputs: session.outputNames,
  sizes: {},
};

async function runSize(h, w) {
  const n = 3 * h * w;
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i += 1) raw[i] = ((i * 17) % 255) / 255;
  const padded = padNchw(raw, h, w);
  const tensor = new ort.Tensor('float32', padded.data, padded.dims);
  await session.run({ input: tensor });
  const memBefore = rssMb();
  const tInfer0 = performance.now();
  const out = await session.run({ input: tensor });
  const inferMs = Math.round(performance.now() - tInfer0);
  const memAfter = rssMb();
  const y = cropNchw(out.output.data, padded.dims[2], padded.dims[3], padded.origH, padded.origW);
  let ymin = Infinity;
  let ymax = -Infinity;
  let finite = true;
  for (let i = 0; i < y.length; i += 1) {
    const v = y[i];
    if (!Number.isFinite(v)) finite = false;
    if (v < ymin) ymin = v;
    if (v > ymax) ymax = v;
  }
  results.sizes[`${h}x${w}`] = {
    inferMs,
    rssMbBefore: memBefore,
    rssMbAfter: memAfter,
    ymin,
    ymax,
    finite,
    padded: padded.dims,
  };
}

for (const [h, w] of [
  [128, 128],
  [256, 256],
  [384, 384],
]) {
  console.log('running', h, w, 'rss', rssMb());
  try {
    await runSize(h, w);
  } catch (e) {
    results.sizes[`${h}x${w}`] = { error: String(e) };
  }
}

try {
  console.log('running 512 rss', rssMb());
  await runSize(512, 512);
} catch (e) {
  results.sizes['512x512'] = { error: String(e) };
}

results.rssMbEnd = rssMb();
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
