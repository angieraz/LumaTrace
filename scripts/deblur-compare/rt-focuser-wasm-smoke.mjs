/**
 * Isolated Stage 5.3 smoke: RT-Focuser ONNX on ORT Web 1.31.1 WASM.
 * Does not touch production adapters/Workers.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..', '..');
const modelPath = join(root, 'docs', 'research', 'deblur-compare', 'rt_focuser_wint8_afp16.onnx');
const outPath = join(root, 'docs', 'research', 'deblur-compare', 'rt_wasm_smoke.json');
const EXPECTED_SHA =
  '1943fa1f7dca041583d237ba66e7c89a272d3582b87f1b71dd143e84ff993d0e';

const bytes = readFileSync(modelPath);
const sha = createHash('sha256').update(bytes).digest('hex');
if (sha !== EXPECTED_SHA) {
  throw new Error(`SHA mismatch: ${sha}`);
}

const ortMod = await import(pathToFileURL(join(root, 'vendor/onnxruntime/ort.wasm.min.mjs')).href);
const ort = ortMod.default ?? ortMod;
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;
ort.env.wasm.wasmPaths = pathToFileURL(join(root, 'vendor/onnxruntime/')).href + '/';

const tLoad0 = performance.now();
const session = await ort.InferenceSession.create(bytes, {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
});
const loadMs = performance.now() - tLoad0;

const results = {
  sha256: sha,
  byteLength: bytes.length,
  loadMs: Math.round(loadMs),
  inputs: session.inputNames,
  outputs: session.outputNames,
  sizes: {},
};

function float32ToFloat16Bits(f32) {
  const out = new Uint16Array(f32.length);
  const view = new DataView(new ArrayBuffer(4));
  for (let i = 0; i < f32.length; i += 1) {
    view.setFloat32(0, f32[i]);
    const x = view.getUint32(0);
    const sign = (x >>> 16) & 0x8000;
    let exp = ((x >>> 23) & 0xff) - 127 + 15;
    let mant = x & 0x7fffff;
    if (exp <= 0) {
      out[i] = sign;
      continue;
    }
    if (exp >= 31) {
      out[i] = sign | 0x7c00;
      continue;
    }
    out[i] = sign | (exp << 10) | (mant >>> 13);
  }
  return out;
}

function float16BitsToNumber(u16) {
  const sign = (u16 & 0x8000) ? -1 : 1;
  const exp = (u16 >> 10) & 0x1f;
  const mant = u16 & 0x3ff;
  if (exp === 0) return sign * (mant / 1024) * 2 ** -14;
  if (exp === 31) return mant ? NaN : sign * Infinity;
  return sign * (1 + mant / 1024) * 2 ** (exp - 15);
}

async function runSize(h, w) {
  const n = 1 * 3 * h * w;
  const f32 = new Float32Array(n);
  for (let i = 0; i < n; i += 1) f32[i] = (i % 97) / 97;
  const f16bits = float32ToFloat16Bits(f32);
  const tensor = new ort.Tensor('float16', f16bits, [1, 3, h, w]);
  await session.run({ input: tensor });
  const t0 = performance.now();
  const out = await session.run({ input: tensor });
  const ms = performance.now() - t0;
  const y = out.output;
  const data = y.data;
  let ymin = Infinity;
  let ymax = -Infinity;
  for (let i = 0; i < data.length; i += 1) {
    const raw = data[i];
    const v = typeof raw === 'number' && data instanceof Uint16Array ? float16BitsToNumber(raw) : Number(raw);
    if (v < ymin) ymin = v;
    if (v > ymax) ymax = v;
  }
  results.sizes[`${h}x${w}`] = {
    ms: Math.round(ms),
    dtype: 'float16',
    dims: y.dims,
    ymin,
    ymax,
  };
}

for (const [h, w] of [
  [128, 128],
  [256, 256],
]) {
  await runSize(h, w);
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
