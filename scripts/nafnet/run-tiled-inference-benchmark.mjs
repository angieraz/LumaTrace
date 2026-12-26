/**
 * Stage 5.2E — NAFNet tiled vs full-frame benchmark (ORT Web 1.31.1 WASM).
 * Experimental only; does not change production limits/adapter/Worker.
 *
 * Usage: node scripts/nafnet/run-tiled-inference-benchmark.mjs
 */
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { psnrRGB, ssimRGB, hwcToUint8, clamp01 } from './metrics.mjs';
import { encodePngRgb } from './png-encode.mjs';
import { runFullFrameRaw, runTiledRaw, diffStats, nchwToHwc } from './experimental/nafnet-tiled-run.mjs';

const HARD_LIMIT_MS = 900000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(root, 'docs', 'research', 'nafnet-tiled');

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
const gates = require(path.join(root, 'core', 'quality', 'nafnet-quality-gates.js'));
const NA = require(path.join(root, 'core', 'adapters', 'nafnet-deblur-adapter.js'));

const MODEL_BYTES = new Uint8Array(
  fs.readFileSync(path.join(root, 'vendor', 'models', 'nafnet-gopro-w32', 'nafnet-gopro-w32.onnx'))
);
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const QUALITY = path.join(root, 'docs', 'research', 'nafnet-quality');

fs.mkdirSync(path.join(OUT, 'meta'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'compare'), { recursive: true });

function readF32Hwc(rel, h, w) {
  const buf = fs.readFileSync(path.join(QUALITY, rel));
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

function hwcFloatToNchw(hwc, h, w) {
  const plane = h * w;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    out[i] = hwc[i * 3];
    out[plane + i] = hwc[i * 3 + 1];
    out[2 * plane + i] = hwc[i * 3 + 2];
  }
  return out;
}

function makeSyntheticCrossing(h, w) {
  // Strong edges crossing likely tile boundaries (at 128)
  const hwc = new Float32Array(h * w * 3);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 3;
      const v =
        (x > w / 2 ? 0.75 : 0.25) * 0.5 +
        (y > h / 2 ? 0.2 : 0) +
        0.15 * Math.sin((x + y) / 7) +
        ((x + y) % 17 === 0 ? 0.35 : 0);
      hwc[i] = Math.min(1, Math.max(0, v));
      hwc[i + 1] = Math.min(1, Math.max(0, 0.4 + 0.3 * Math.cos(x / 11)));
      hwc[i + 2] = Math.min(1, Math.max(0, 0.55 - 0.2 * (y / h)));
    }
  }
  // Soft motion-like smear horizontally for "blurred" input
  const blur = new Float32Array(hwc.length);
  const radius = 6;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const xx = Math.min(w - 1, Math.max(0, x + k));
        const p = (y * w + xx) * 3;
        r += hwc[p];
        g += hwc[p + 1];
        b += hwc[p + 2];
        n += 1;
      }
      const o = (y * w + x) * 3;
      blur[o] = r / n;
      blur[o + 1] = g / n;
      blur[o + 2] = b / n;
    }
  }
  return { clean: hwc, blurred: blur, height: h, width: w, id: `synth_cross_${w}x${h}` };
}

function round(n, d = 6) {
  if (n == null || !Number.isFinite(n)) return n;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

async function main() {
  const mem = (label) => {
    const m = process.memoryUsage();
    return {
      label,
      rssMB: Math.round((m.rss / 1048576) * 10) / 10,
      heapMB: Math.round((m.heapUsed / 1048576) * 10) / 10,
    };
  };

  console.log('Loading NAFNet session…');
  const sessionOpts = {
    modelBytes: MODEL_BYTES,
    runtime: {
      moduleUrl: pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href,
      wasmPaths: pathToFileURL(ORT_DIR).href + '/',
      numThreads: 1,
    },
  };
  await NA.ensureNafnetSession(sessionOpts);
  const st = NA.getNafnetDeblurState();
  // Access ort via a tiny probe run is awkward — import ORT same way as adapter
  const ortMod = await import(sessionOpts.runtime.moduleUrl);
  const ort = ortMod.InferenceSession ? ortMod : ortMod.default;
  const session = await NA.ensureNafnetSession(sessionOpts);

  const configs = [
    { tileSize: 128, overlap: 0 },
    { tileSize: 128, overlap: 16 },
    { tileSize: 128, overlap: 32 },
    { tileSize: 256, overlap: 0 },
    { tileSize: 256, overlap: 16 },
    { tileSize: 256, overlap: 32 },
  ];

  const cases = [];

  // Photo / synth from 5.2C that are safe full-frame (256²)
  for (const id of ['photo_img1_motion', 'realish_img104_shake', 'synth_building_motion_L15_A30']) {
    const blurRel = `blurred/${id}.f32`;
    const cleanRel = `clean/${id}.f32`;
    if (!fs.existsSync(path.join(QUALITY, blurRel))) continue;
    const h = 256;
    const w = 256;
    cases.push({
      id,
      height: h,
      width: w,
      blurred: readF32Hwc(blurRel, h, w),
      clean: fs.existsSync(path.join(QUALITY, cleanRel)) ? readF32Hwc(cleanRel, h, w) : null,
      kind: 'benchmark',
    });
  }

  // Synthetic with edges crossing 128 boundaries
  const syn = makeSyntheticCrossing(256, 256);
  cases.push({
    id: syn.id,
    height: syn.height,
    width: syn.width,
    blurred: syn.blurred,
    clean: syn.clean,
    kind: 'synthetic_crossing',
  });

  // Slightly larger than one 256 tile but within hard max (320×256 = 81920 < 147456)
  const syn2 = makeSyntheticCrossing(256, 320);
  cases.push({
    id: syn2.id,
    height: syn2.height,
    width: syn2.width,
    blurred: syn2.blurred,
    clean: syn2.clean,
    kind: 'synthetic_crossing_wide',
  });

  const results = [];
  const memoryLog = [mem('start')];

  for (const c of cases) {
    console.log(`\n=== Case ${c.id} ${c.width}×${c.height} ===`);
    const inputNchw = hwcFloatToNchw(c.blurred, c.height, c.width);

    const full = await runFullFrameRaw(NA, ort, session, inputNchw, c.height, c.width);
    const fullGate = gates.evaluateNafnetQualityGates(full.rawNchw, {
      height: c.height,
      width: c.width,
      inputNchw,
    });
    console.log(
      `  full-frame: ${full.inferenceMs.toFixed(0)}ms gate=${fullGate.decision} clip%=${fullGate.analysis.clipPct.toFixed(2)}`
    );

    if (!fullGate.accepted) {
      results.push({
        id: c.id,
        kind: c.kind,
        size: [c.height, c.width],
        fullFrame: { ok: false, gate: fullGate.decision, inferenceMs: round(full.inferenceMs, 1) },
        note: 'Full-frame rejected by gates; tiled comparison skipped for fairness.',
        tiled: [],
      });
      continue;
    }

    // Save full-frame preview
    const fullHwc = clamp01(nchwToHwc(full.rawNchw, c.height, c.width));
    fs.writeFileSync(
      path.join(OUT, 'compare', `${c.id}_full.png`),
      encodePngRgb(hwcToUint8(fullHwc), c.width, c.height)
    );

    let fullPsnr = null;
    let fullSsim = null;
    if (c.clean) {
      fullPsnr = psnrRGB(fullHwc, c.clean, c.height, c.width);
      fullSsim = ssimRGB(fullHwc, c.clean, c.height, c.width);
    }

    const tiledRows = [];
    for (const cfg of configs) {
      // Skip configs that don't tile (single tile) when image fits in one tile — still valid identity check
      const t0 = performance.now();
      const tiled = await runTiledRaw(NA, gates, ort, session, inputNchw, c.height, c.width, cfg);
      const wallMs = performance.now() - t0;
      if (!tiled.ok) {
        console.log(`  tile ${cfg.tileSize}/ov${cfg.overlap}: REJECT ${tiled.code} ${tiled.message}`);
        tiledRows.push({
          ...cfg,
          ok: false,
          code: tiled.code,
          message: tiled.message,
          inferenceMs: round(tiled.inferenceMs, 1),
          wallMs: round(wallMs, 1),
          tiles: tiled.plan ? tiled.plan.tiles.length : null,
          failedTile: tiled.failedTile,
        });
        continue;
      }

      const d = diffStats(full.rawNchw, tiled.rawNchw, c.height, c.width, tiled.seamIndices);
      const tiledHwc = clamp01(nchwToHwc(tiled.rawNchw, c.height, c.width));
      let psnr = null;
      let ssim = null;
      if (c.clean) {
        psnr = psnrRGB(tiledHwc, c.clean, c.height, c.width);
        ssim = ssimRGB(tiledHwc, c.clean, c.height, c.width);
      }

      const row = {
        ...cfg,
        ok: true,
        tiles: tiled.plan.tiles.length,
        inferenceMs: round(tiled.inferenceMs, 1),
        wallMs: round(wallMs, 1),
        vsFull: {
          maxAbs: round(d.maxAbs),
          meanAbs: round(d.meanAbs),
          rmse: round(d.rmse),
          seamMaxAbs: round(d.seamMaxAbs),
          seamMeanAbs: round(d.seamMeanAbs),
          seamPixels: d.seamPixels,
        },
        vsClean: c.clean
          ? {
              psnr: round(psnr, 4),
              ssim: round(ssim, 6),
              psnrDeltaVsFull: round(psnr - fullPsnr, 4),
              ssimDeltaVsFull: round(ssim - fullSsim, 6),
            }
          : null,
        fullGate: tiled.fullGate.decision,
        clipPct: round(tiled.fullGate.analysis.clipPct, 4),
      };
      tiledRows.push(row);
      console.log(
        `  tile ${cfg.tileSize}/ov${cfg.overlap}: tiles=${row.tiles} max|Δ|=${row.vsFull.maxAbs} seamMax=${row.vsFull.seamMaxAbs} infer=${row.inferenceMs}ms`
      );

      if (cfg.overlap === 32 || cfg.overlap === 0) {
        fs.writeFileSync(
          path.join(OUT, 'compare', `${c.id}_t${cfg.tileSize}_o${cfg.overlap}.png`),
          encodePngRgb(hwcToUint8(tiledHwc), c.width, c.height)
        );
      }
    }

    results.push({
      id: c.id,
      kind: c.kind,
      size: [c.height, c.width],
      fullFrame: {
        ok: true,
        inferenceMs: round(full.inferenceMs, 1),
        gate: fullGate.decision,
        clipPct: round(fullGate.analysis.clipPct, 4),
        vsClean: c.clean
          ? { psnr: round(fullPsnr, 4), ssim: round(fullSsim, 6) }
          : null,
      },
      tiled: tiledRows,
    });
    memoryLog.push(mem(`after_${c.id}`));
  }

  // Unsafe tile rejection smoke: use known-bad full image with tiling
  console.log('\n=== Unsafe tile rejection ===');
  let unsafeTest = null;
  const badPath = path.join(QUALITY, 'real_inputs/real_img0_as_is.f32');
  if (fs.existsSync(badPath)) {
    const hwc = readF32Hwc('real_inputs/real_img0_as_is.f32', 256, 256);
    const nchw = hwcFloatToNchw(hwc, 256, 256);
    const tiled = await runTiledRaw(NA, gates, ort, session, nchw, 256, 256, {
      tileSize: 128,
      overlap: 16,
    });
    unsafeTest = {
      id: 'real_img0_as_is',
      ok: tiled.ok,
      code: tiled.code,
      failedTile: tiled.failedTile,
      message: tiled.message,
    };
    console.log('  ', unsafeTest);
  }

  memoryLog.push(mem('end'));
  await NA.releaseNafnetSession();

  const report = {
    stage: '5.2E',
    created: new Date().toISOString(),
    note: 'Experimental tiled inference; production adapter/Worker unchanged.',
    modelSha256: NA.NAFNET_MODEL.sha256,
    configs,
    results,
    unsafeTileRejection: unsafeTest,
    memory: memoryLog,
  };
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(report, null, 2));
  console.log('\nWrote', path.join(OUT, 'results.json'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
