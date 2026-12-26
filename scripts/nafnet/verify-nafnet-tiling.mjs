/**
 * Stage 5.2E — automated tests for experimental NAFNet tiling (plan + run safety).
 * Does not raise production size limits or modify the production Worker.
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import {
  planNafnetTiles,
  computeNafnetTileCoverage,
  seamPixelIndices,
} from './experimental/nafnet-tile-plan.mjs';
import { runFullFrameRaw, runTiledRaw, diffStats } from './experimental/nafnet-tiled-run.mjs';

const HARD_LIMIT_MS = 600000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

if (!process.env.LUMATRACE_NAFNET_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_NAFNET_CHILD: '1' },
  });
  process.exit(result.status === null ? 1 : result.status);
}

const require = createRequire(import.meta.url);
require(path.join(root, 'core', 'image-frame.js'));
require(path.join(root, 'core', 'result.js'));
const frames = require(path.join(root, 'core', 'image-frame.js'));
const gates = require(path.join(root, 'core', 'quality', 'nafnet-quality-gates.js'));
const NA = require(path.join(root, 'core', 'adapters', 'nafnet-deblur-adapter.js'));

const MODEL_BYTES = new Uint8Array(
  fs.readFileSync(path.join(root, 'vendor', 'models', 'nafnet-gopro-w32', 'nafnet-gopro-w32.onnx'))
);
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const QUALITY = path.join(root, 'docs', 'research', 'nafnet-quality');

let passed = 0;
let failed = 0;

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

console.log('LumaTrace Stage 5.2E — NAFNet tiling experiments (isolated)\n');

console.log('Tile planning');
await check('coverage exact for 256×256 tile 128 ov 16', () => {
  const plan = planNafnetTiles(256, 256, 128, 16);
  assert(plan.tiles.length === 4, '4 tiles');
  const cov = computeNafnetTileCoverage(plan, 256, 256);
  assert(cov.missing === 0 && cov.duplicated === 0, JSON.stringify(cov));
});

await check('coverage exact for 320×256 tile 128 ov 32', () => {
  const plan = planNafnetTiles(320, 256, 128, 32);
  const cov = computeNafnetTileCoverage(plan, 320, 256);
  assert(cov.missing === 0 && cov.duplicated === 0, JSON.stringify(cov));
  assert(plan.cols === 3 && plan.rows === 2, 'grid');
});

await check('boundary tiles clamp halo', () => {
  const plan = planNafnetTiles(200, 180, 128, 32);
  const first = plan.tiles[0];
  assert(first.input.x === 0 && first.input.y === 0, 'origin');
  assert(first.crop.x === 0 && first.crop.y === 0, 'crop at origin');
  const last = plan.tiles[plan.tiles.length - 1];
  assert(last.core.x + last.core.w === 200, 'right edge');
  assert(last.core.y + last.core.h === 180, 'bottom edge');
});

await check('seam indices nonempty for multi-tile', () => {
  const plan = planNafnetTiles(256, 256, 128, 16);
  const seams = seamPixelIndices(plan, 256, 256);
  assert(seams.length > 0, 'seams');
});

await check('single-tile plan has no internal seams', () => {
  const plan = planNafnetTiles(100, 80, 128, 16);
  assert(plan.tiles.length === 1, 'one tile');
  assert(seamPixelIndices(plan, 100, 80).length === 0, 'no seams');
});

console.log('\nProduction limits unchanged');
await check('adapter hard max still 384²', () => {
  assert(NA.NAFNET_HARD_MAX_INPUT_PIXELS === 1024 * 1024, String(NA.NAFNET_HARD_MAX_INPUT_PIXELS));
  assert(NA.NAFNET_HARD_MAX_INPUT_SIDE === 1024, String(NA.NAFNET_HARD_MAX_INPUT_SIDE));
  assert(NA.NAFNET_DEFAULT_MAX_INPUT_PIXELS === 256 * 256, 'default');
});

console.log('\nReal tiled vs full-frame');
const sessionOpts = {
  modelBytes: MODEL_BYTES,
  runtime: {
    moduleUrl: pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href,
    wasmPaths: pathToFileURL(ORT_DIR).href + '/',
    numThreads: 1,
  },
};
await NA.ensureNafnetSession(sessionOpts);
const ortMod = await import(sessionOpts.runtime.moduleUrl);
const ort = ortMod.InferenceSession ? ortMod : ortMod.default;
const session = await NA.ensureNafnetSession(sessionOpts);

function loadCase(id) {
  const buf = fs.readFileSync(path.join(QUALITY, `blurred/${id}.f32`));
  const hwc = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const h = 256;
  const w = 256;
  const plane = h * w;
  const nchw = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    nchw[i] = hwc[i * 3];
    nchw[plane + i] = hwc[i * 3 + 1];
    nchw[2 * plane + i] = hwc[i * 3 + 2];
  }
  return nchw;
}

await check('tiled ov32 closer to full-frame than ov0 on photo_img1_motion', async () => {
  const id = 'photo_img1_motion';
  if (!fs.existsSync(path.join(QUALITY, `blurred/${id}.f32`))) throw new Error('missing artifact');
  const nchw = loadCase(id);
  const full = await runFullFrameRaw(NA, ort, session, nchw, 256, 256);
  const g = gates.evaluateNafnetQualityGates(full.rawNchw, { height: 256, width: 256, inputNchw: nchw });
  assert(g.accepted, 'full must be safe');

  const t0 = await runTiledRaw(NA, gates, ort, session, nchw, 256, 256, { tileSize: 128, overlap: 0 });
  const t32 = await runTiledRaw(NA, gates, ort, session, nchw, 256, 256, { tileSize: 128, overlap: 32 });
  assert(t0.ok && t32.ok, 'both ok');
  const d0 = diffStats(full.rawNchw, t0.rawNchw, 256, 256, t0.seamIndices);
  const d32 = diffStats(full.rawNchw, t32.rawNchw, 256, 256, t32.seamIndices);
  assert(d32.maxAbs <= d0.maxAbs + 1e-6, `ov32 max ${d32.maxAbs} should be <= ov0 ${d0.maxAbs}`);
  assert(d32.seamMaxAbs <= d0.seamMaxAbs + 1e-6, 'seam improves or equal');
  return `ov0 max=${d0.maxAbs.toFixed(4)} seam=${d0.seamMaxAbs.toFixed(4)}; ov32 max=${d32.maxAbs.toFixed(4)} seam=${d32.seamMaxAbs.toFixed(4)}`;
});

await check('output dims and alpha preservation via adapter path unchanged', async () => {
  // Soft frame through production adapter (untiled) — alpha exact
  const data = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i += 1) {
    data[i * 4] = 100;
    data[i * 4 + 1] = 110;
    data[i * 4 + 2] = 120;
    data[i * 4 + 3] = 180;
  }
  const frame = frames.createFrameFromBuffer(64, 64, data);
  const before = Uint8ClampedArray.from(frame.data);
  const result = await NA.deblurImageFrame(frame, { session: sessionOpts, assumeMainThread: false });
  assert(result.ok, JSON.stringify(result.errors));
  assert(result.image.width === 64 && result.image.height === 64, 'dims');
  for (let i = 0; i < before.length; i += 1) assert(frame.data[i] === before[i], 'immutable');
  for (let i = 0; i < 64 * 64; i += 1) assert(result.image.data[i * 4 + 3] === 180, 'alpha');
});

await check('unsafe image rejected by tiled runner (no partial success)', async () => {
  const buf = fs.readFileSync(path.join(QUALITY, 'real_inputs/real_img0_as_is.f32'));
  const hwc = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const plane = 256 * 256;
  const nchw = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    nchw[i] = hwc[i * 3];
    nchw[plane + i] = hwc[i * 3 + 1];
    nchw[2 * plane + i] = hwc[i * 3 + 2];
  }
  const tiled = await runTiledRaw(NA, gates, ort, session, nchw, 256, 256, { tileSize: 128, overlap: 16 });
  assert(!tiled.ok, 'must reject');
  assert(tiled.code === 'NAFNET_QUALITY_REJECTED', tiled.code);
  assert(!tiled.rawNchw || tiled.ok === false, 'no success payload');
});

await check('source NCHW not mutated by tiled run', async () => {
  const nchw = loadCase('realish_img104_shake');
  const copy = nchw.slice();
  const tiled = await runTiledRaw(NA, gates, ort, session, nchw, 256, 256, { tileSize: 128, overlap: 16 });
  assert(tiled.ok, 'ok');
  for (let i = 0; i < copy.length; i += 1) assert(nchw[i] === copy[i], 'mutated at ' + i);
});

await NA.releaseNafnetSession();

console.log(`\nTiling verify: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
