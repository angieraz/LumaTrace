/**
 * LumaTrace Stage 4.2D — tile overlap experiment for Real-ESRGAN general-x4v3.
 * Compares tiled inference (halo-per-side overlap) with untiled inference from the same
 * session on deterministic photo-like content. Writes JSON + PNG crops around a seam
 * intersection to docs/research/sr-tiling/. Node, WASM single-thread; hard time limit.
 *
 * Usage: node scripts/sr/tile-overlap-experiment.mjs
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath, pathToFileURL } from 'url';

const HARD_LIMIT_MS = 1200000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!process.env.LUMATRACE_SR_CHILD) {
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_SR_CHILD: '1' },
  });
  if (r.error && r.error.code === 'ETIMEDOUT') console.error(`killed after ${HARD_LIMIT_MS}ms`);
  process.exit(r.status === null ? 1 : r.status);
}

const require = createRequire(import.meta.url);
const frames = require(path.join(root, 'core', 'image-frame.js'));
require(path.join(root, 'core', 'result.js'));
const SRA = require(path.join(root, 'core', 'adapters', 'super-resolution-adapter.js'));
const SRT = require(path.join(root, 'core', 'adapters', 'super-resolution-tiling.js'));

const OUT_DIR = path.join(root, 'docs', 'research', 'sr-tiling');
fs.mkdirSync(OUT_DIR, { recursive: true });
const ortDir = path.join(root, 'vendor', 'onnxruntime');
const SESSION = {
  runtime: { moduleUrl: pathToFileURL(path.join(ortDir, 'ort.wasm.min.mjs')).href, wasmPaths: pathToFileURL(ortDir).href + '/', numThreads: 1 },
  modelBytes: new Uint8Array(fs.readFileSync(path.join(root, 'vendor', 'models', 'realesr-general-x4v3', 'realesr-general-x4v3.onnx'))),
};
const OVERLAPS = [8, 16, 32, 48, 64, 72];
// Acceptance target fixed before measuring: rounding-level differences only.
const TARGET = { maxAbs: 1, bandMae: 0.05 };

function photoLike(w, h, seed) {
  let s = seed >>> 0;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      let r = 90 + 80 * Math.sin(x / 47) + 40 * Math.cos(y / 31);
      let g = 110 + 70 * Math.cos((x + y) / 53);
      let b = 120 + 60 * Math.sin((x - y) / 41);
      const fine = 35 * Math.sin(x * 0.9) * Math.sin(y * 0.7);
      if ((x / 64 + y / 96) % 2 < 1) {
        r += fine;
        g += fine;
        b += fine;
      }
      const dx = x - w * 0.5;
      const dy = y - h * 0.5;
      const rad = Math.sqrt(dx * dx + dy * dy);
      if (Math.abs(rad - w * 0.3) < 2) r = g = b = 20;
      if (Math.abs(x - y) < 1.5 || Math.abs(x + y - w) < 1.5) r = g = b = 240;
      if (y % 23 < 3 && x % 50 < 30) r = g = b = 10;
      const n = (rand() - 0.5) * 30;
      data[p] = r + n;
      data[p + 1] = g + n;
      data[p + 2] = b + n;
      data[p + 3] = 255;
    }
  }
  return frames.createFrameFromBuffer(w, h, data);
}

function compare(ref, test, width, height, tileSize) {
  const outW = width * 4;
  const outH = height * 4;
  const seamsX = [];
  const seamsY = [];
  for (let s = tileSize; s < width; s += tileSize) seamsX.push(s * 4);
  for (let s = tileSize; s < height; s += tileSize) seamsY.push(s * 4);
  const BAND = 8;
  let maxAbs = 0;
  let sumAbs = 0;
  let sumSq = 0;
  let differing = 0;
  let bandSum = 0;
  let bandN = 0;
  let bandMax = 0;
  let interiorSum = 0;
  let interiorN = 0;
  for (let y = 0; y < outH; y += 1) {
    const dyMin = seamsY.reduce((m, s) => Math.min(m, Math.abs(y - s + 0.5)), Infinity);
    for (let x = 0; x < outW; x += 1) {
      const dxMin = seamsX.reduce((m, s) => Math.min(m, Math.abs(x - s + 0.5)), Infinity);
      const inBand = Math.min(dxMin, dyMin) <= BAND;
      const p = (y * outW + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const d = Math.abs(ref[p + c] - test[p + c]);
        if (d) differing += 1;
        if (d > maxAbs) maxAbs = d;
        sumAbs += d;
        sumSq += d * d;
        if (inBand) {
          bandSum += d;
          bandN += 1;
          if (d > bandMax) bandMax = d;
        } else {
          interiorSum += d;
          interiorN += 1;
        }
      }
    }
  }
  // Seam step excess: mean |step across seam| in test minus reference (visible-seam indicator).
  let stepExcess = 0;
  let stepN = 0;
  const lum = (a, p) => 0.299 * a[p] + 0.587 * a[p + 1] + 0.114 * a[p + 2];
  for (const sx of seamsX) {
    for (let y = 0; y < outH; y += 1) {
      const p1 = (y * outW + sx) * 4;
      const p0 = p1 - 4;
      stepExcess += Math.abs(lum(test, p1) - lum(test, p0)) - Math.abs(lum(ref, p1) - lum(ref, p0));
      stepN += 1;
    }
  }
  for (const sy of seamsY) {
    for (let x = 0; x < outW; x += 1) {
      const p1 = (sy * outW + x) * 4;
      const p0 = p1 - outW * 4;
      stepExcess += Math.abs(lum(test, p1) - lum(test, p0)) - Math.abs(lum(ref, p1) - lum(ref, p0));
      stepN += 1;
    }
  }
  const n = outW * outH * 3;
  const mse = sumSq / n;
  return {
    maxAbs,
    mae: sumAbs / n,
    psnrDb: mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse),
    differingValues: differing,
    differingPct: (100 * differing) / n,
    bandMae: bandN ? bandSum / bandN : 0,
    bandMaxAbs: bandMax,
    interiorMae: interiorN ? interiorSum / interiorN : 0,
    seamStepExcess: stepN ? stepExcess / stepN : 0,
  };
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function writePng(file, rgba, w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
function crop(rgba, outW, x0, y0, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) out.set(rgba.subarray(((y0 + y) * outW + x0) * 4, ((y0 + y) * outW + x0 + w) * 4), y * w * 4);
  return out;
}
function diffHeat(ref, test, outW, x0, y0, w, h, gain) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = ((y0 + y) * outW + x0 + x) * 4;
      const d = Math.max(Math.abs(ref[p] - test[p]), Math.abs(ref[p + 1] - test[p + 1]), Math.abs(ref[p + 2] - test[p + 2]));
      const q = (y * w + x) * 4;
      out[q] = d * gain;
      out[q + 1] = d ? Math.min(255, d * gain * 0.25) : 0;
      out[q + 2] = 0;
      out[q + 3] = 255;
    }
  }
  return out;
}

async function experiment(label, w, h, tileSize, overlaps, cropAt) {
  const frame = photoLike(w, h, 20261208);
  console.log(`\n[${label}] ${w}×${h}, tileSize ${tileSize}: untiled reference…`);
  const ref = await SRA.upscaleImageFrameX4(frame, { session: SESSION, maxInputPixels: 512 * 512 });
  if (!ref.ok) throw new Error('reference failed: ' + JSON.stringify(ref.errors));
  console.log(`  reference inference ${Math.round(ref.meta.timings.inferenceMs)}ms`);
  const rows = [];
  const outW = w * 4;
  for (const overlap of overlaps) {
    const t = await SRT.upscaleImageFrameX4Tiled(frame, { session: SESSION, tileSize, overlap });
    if (!t.ok) throw new Error(`tiled overlap ${overlap} failed: ` + JSON.stringify(t.errors));
    const m = compare(ref.image.data, t.image.data, w, h, tileSize);
    const row = {
      overlap,
      sharedWidth: 2 * overlap,
      tiles: t.meta.tiling.totalTiles,
      overheadRatio: Math.round(t.meta.tiling.overheadRatio * 1000) / 1000,
      inferenceMs: Math.round(t.meta.timings.inferenceMs),
      ...m,
      meetsTarget: m.maxAbs <= TARGET.maxAbs && m.bandMae <= TARGET.bandMae,
    };
    rows.push(row);
    console.log(
      `  overlap ${String(overlap).padStart(2)} (shared ${2 * overlap}): max ${m.maxAbs}, MAE ${m.mae.toFixed(5)}, PSNR ${m.psnrDb === Infinity ? '∞' : m.psnrDb.toFixed(2)} dB, ` +
        `band MAE ${m.bandMae.toFixed(5)} (max ${m.bandMaxAbs}), interior MAE ${m.interiorMae.toFixed(5)}, step excess ${m.seamStepExcess.toFixed(4)}, ` +
        `differing ${m.differingValues} (${m.differingPct.toFixed(4)}%), ${row.inferenceMs}ms, overhead ×${row.overheadRatio} ${row.meetsTarget ? 'PASS' : 'fail'}`
    );
    if (cropAt) {
      const [cx, cy, cs] = cropAt;
      writePng(path.join(OUT_DIR, `${label}-overlap${overlap}-tiled.png`), crop(t.image.data, outW, cx, cy, cs, cs), cs, cs);
      writePng(path.join(OUT_DIR, `${label}-overlap${overlap}-diff-x32.png`), diffHeat(ref.image.data, t.image.data, outW, cx, cy, cs, cs, 32), cs, cs);
    }
  }
  if (cropAt) {
    const [cx, cy, cs] = cropAt;
    writePng(path.join(OUT_DIR, `${label}-reference.png`), crop(ref.image.data, outW, cx, cy, cs, cs), cs, cs);
  }
  return { label, width: w, height: h, tileSize, referenceInferenceMs: Math.round(ref.meta.timings.inferenceMs), rows };
}

const results = { target: TARGET, overlapConvention: 'halo-per-side (neighbouring inference regions share 2×overlap input px)', experiments: [] };
// Many seams quickly: 128 px cores on 384×384 (2 vertical + 2 horizontal seams). Crop centred on seam (128,128)→(512,512).
results.experiments.push(await experiment('A-384-tile128', 384, 384, 128, OVERLAPS, [512 - 96, 512 - 96, 192]));
fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
// Default configuration confirmation: 256 px cores on 512×512 (seam at 256 → 1024 output).
const confirm = (process.env.SR_CONFIRM_OVERLAPS || '32,48').split(',').map(Number);
results.experiments.push(await experiment('B-512-tile256', 512, 512, 256, confirm, null));
fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
console.log('\nwrote', path.relative(root, path.join(OUT_DIR, 'results.json')));
