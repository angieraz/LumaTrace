/**
 * Stage 6.1A research quality benchmark (Restormer vs Unsharp vs NAFNet).
 * Reads existing nafnet-quality *.f32 fixtures (no new deps). Research-only.
 *
 * Usage: node scripts/restormer/run-quality-benchmark.mjs
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { psnrRGB, ssimRGB, nchwToHwc, hwcToNchw, clamp01 } from '../nafnet/metrics.mjs';
import { encodePngRgb } from '../nafnet/png-encode.mjs';
import {
  prepareInferenceInput,
  postprocessOutput,
  round,
} from './restormer-wasm-lib.mjs';

const HARD_LIMIT_MS = 1800000;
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
const NAFNET = path.join(root, 'vendor', 'models', 'nafnet-gopro-w32', 'nafnet-gopro-w32.onnx');
const QUALITY = path.join(root, 'docs', 'research', 'nafnet-quality');
const OUT_DIR = path.join(root, 'docs', 'research', 'restormer-dpdd', 'quality');
const OUT_JSON = path.join(root, 'docs', 'research', 'restormer-dpdd', 'quality.json');

function readF32Hwc(rel, w, h) {
  const buf = fs.readFileSync(path.join(QUALITY, rel));
  const expected = w * h * 3 * 4;
  if (buf.length !== expected) throw new Error(`${rel} size ${buf.length} != ${expected}`);
  return new Float32Array(buf.buffer, buf.byteOffset, w * h * 3);
}

/** Gradient magnitude correlation vs clean (edge/detail proxy). */
function edgeScore(pred, clean, h, w) {
  const gp = gradMag(pred, h, w);
  const gc = gradMag(clean, h, w);
  let num = 0;
  let dn1 = 0;
  let dn2 = 0;
  for (let i = 0; i < gp.length; i += 1) {
    num += gp[i] * gc[i];
    dn1 += gp[i] * gp[i];
    dn2 += gc[i] * gc[i];
  }
  const den = Math.sqrt(dn1 * dn2) + 1e-12;
  return num / den;
}

function gradMag(hwc, h, w) {
  const out = new Float64Array(h * w);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const x2 = Math.min(w - 1, x + 1);
      const y2 = Math.min(h - 1, y + 1);
      let gx = 0;
      let gy = 0;
      for (let c = 0; c < 3; c += 1) {
        gx += hwc[(y * w + x2) * 3 + c] - hwc[i * 3 + c];
        gy += hwc[(y2 * w + x) * 3 + c] - hwc[i * 3 + c];
      }
      out[i] = Math.hypot(gx / 3, gy / 3);
    }
  }
  return out;
}

function unsharpHwc(hwc, h, w, amount = 1.0) {
  const blur = new Float32Array(hwc.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 3; c += 1) {
        let acc = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const yy = Math.min(h - 1, Math.max(0, y + dy));
            const xx = Math.min(w - 1, Math.max(0, x + dx));
            acc += hwc[(yy * w + xx) * 3 + c];
            n += 1;
          }
        }
        blur[(y * w + x) * 3 + c] = acc / n;
      }
    }
  }
  const out = new Float32Array(hwc.length);
  for (let i = 0; i < hwc.length; i += 1) {
    const v = hwc[i] + amount * (hwc[i] - blur[i]);
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return out;
}

function hwcToRgbU8(hwc) {
  const out = new Uint8Array(hwc.length);
  for (let i = 0; i < hwc.length; i += 1) {
    const v = hwc[i] < 0 ? 0 : hwc[i] > 1 ? 1 : hwc[i];
    out[i] = Math.round(v * 255);
  }
  return out;
}

async function runRestormer(session, ort, nchw, h, w) {
  const prepared = prepareInferenceInput(nchw, h, w);
  const tensor = new ort.Tensor('float32', prepared.data, prepared.dims);
  const t0 = performance.now();
  const outMap = await session.run({ [session.inputNames[0]]: tensor });
  const ms = performance.now() - t0;
  return { nchw: postprocessOutput(outMap[session.outputNames[0]].data, prepared), ms };
}

async function runNafnet(session, ort, nchw, h, w) {
  const { prepareInferenceInput: prep, postprocessOutput: post } = await import('../nafnet/nafnet-wasm-lib.mjs');
  const prepared = prep(nchw, h, w);
  const tensor = new ort.Tensor('float32', prepared.data, prepared.dims);
  const t0 = performance.now();
  const outMap = await session.run({ [session.inputNames[0]]: tensor });
  const ms = performance.now() - t0;
  // NAFNet consumer clamp
  const cropped = post(outMap[session.outputNames[0]].data, prepared);
  const clamped = new Float32Array(cropped.length);
  for (let i = 0; i < cropped.length; i += 1) {
    const v = cropped[i];
    clamped[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return { nchw: clamped, ms };
}

const CASES = [
  { id: 'synth_landscape_defocus_r5', w: 256, h: 256, kind: 'defocus' },
  { id: 'synth_landscape_defocus_r8', w: 256, h: 256, kind: 'defocus' },
  { id: 'synth_building_defocus_r5', w: 256, h: 256, kind: 'defocus' },
  { id: 'synth_text_defocus_r5', w: 256, h: 256, kind: 'defocus' },
  { id: 'synth_texture_defocus_r8', w: 256, h: 256, kind: 'defocus' },
  { id: 'realish_img104_soft', w: 256, h: 256, kind: 'soft' },
  { id: 'photo_img1_motion', w: 256, h: 256, kind: 'motion' },
];

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const ort = await import(pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = pathToFileURL(ORT_DIR).href + '/';

  console.log('Loading Restormer WASM session...');
  const tInit0 = performance.now();
  const restSession = await ort.InferenceSession.create(fs.readFileSync(MODEL), {
    executionProviders: ['wasm'],
  });
  const initMs = performance.now() - tInit0;

  let nafSession = null;
  if (fs.existsSync(NAFNET)) {
    console.log('Loading NAFNet WASM session...');
    nafSession = await ort.InferenceSession.create(fs.readFileSync(NAFNET), {
      executionProviders: ['wasm'],
    });
  }

  const report = {
    stage: '6.1A',
    initMs: round(initMs, 1),
    note: 'DPDD official paired test not vendored. Vehicle fixture not in repo. LPIPS not available (no deps).',
    vehicleFixture: null,
    cases: [],
  };

  for (const c of CASES) {
    const blurRel = `blurred/${c.id}.f32`;
    const cleanRel = `clean/${c.id}.f32`;
    if (!fs.existsSync(path.join(QUALITY, blurRel)) || !fs.existsSync(path.join(QUALITY, cleanRel))) {
      console.log(`skip missing ${c.id}`);
      continue;
    }
    console.log(`\n== ${c.id} (${c.kind}) ==`);
    const blurHwc = readF32Hwc(blurRel, c.w, c.h);
    const cleanHwc = readF32Hwc(cleanRel, c.w, c.h);
    const blurNchw = hwcToNchw(blurHwc, c.h, c.w);

    const rest = await runRestormer(restSession, ort, blurNchw, c.h, c.w);
    const restHwc = clamp01(nchwToHwc(rest.nchw, c.h, c.w));
    const unsharp = unsharpHwc(blurHwc, c.h, c.w, 1.0);

    let nafMetrics = null;
    if (nafSession) {
      const naf = await runNafnet(nafSession, ort, blurNchw, c.h, c.w);
      const nafHwc = clamp01(nchwToHwc(naf.nchw, c.h, c.w));
      nafMetrics = {
        psnr: round(psnrRGB(nafHwc, cleanHwc, c.h, c.w), 3),
        ssim: round(ssimRGB(nafHwc, cleanHwc, c.h, c.w), 4),
        edge: round(edgeScore(nafHwc, cleanHwc, c.h, c.w), 4),
        inferMs: round(naf.ms, 1),
        deltaPsnr: round(psnrRGB(nafHwc, cleanHwc, c.h, c.w) - psnrRGB(blurHwc, cleanHwc, c.h, c.w), 3),
      };
      fs.writeFileSync(
        path.join(OUT_DIR, `${c.id}__nafnet.png`),
        encodePngRgb(hwcToRgbU8(nafHwc), c.w, c.h)
      );
    }

    const row = {
      id: c.id,
      kind: c.kind,
      size: [c.w, c.h],
      blur: {
        psnr: round(psnrRGB(blurHwc, cleanHwc, c.h, c.w), 3),
        ssim: round(ssimRGB(blurHwc, cleanHwc, c.h, c.w), 4),
      },
      restormer: {
        psnr: round(psnrRGB(restHwc, cleanHwc, c.h, c.w), 3),
        ssim: round(ssimRGB(restHwc, cleanHwc, c.h, c.w), 4),
        edge: round(edgeScore(restHwc, cleanHwc, c.h, c.w), 4),
        inferMs: round(rest.ms, 1),
        deltaPsnr: round(psnrRGB(restHwc, cleanHwc, c.h, c.w) - psnrRGB(blurHwc, cleanHwc, c.h, c.w), 3),
      },
      unsharp: {
        psnr: round(psnrRGB(unsharp, cleanHwc, c.h, c.w), 3),
        ssim: round(ssimRGB(unsharp, cleanHwc, c.h, c.w), 4),
        edge: round(edgeScore(unsharp, cleanHwc, c.h, c.w), 4),
        deltaPsnr: round(psnrRGB(unsharp, cleanHwc, c.h, c.w) - psnrRGB(blurHwc, cleanHwc, c.h, c.w), 3),
      },
      nafnet: nafMetrics,
    };
    report.cases.push(row);
    console.log(
      `  blur PSNR ${row.blur.psnr} | Restormer ${row.restormer.psnr} (Δ${row.restormer.deltaPsnr}) ` +
        `| Unsharp ${row.unsharp.psnr} | NAFNet ${nafMetrics ? nafMetrics.psnr : 'n/a'}`
    );

    fs.writeFileSync(path.join(OUT_DIR, `${c.id}__blur.png`), encodePngRgb(hwcToRgbU8(blurHwc), c.w, c.h));
    fs.writeFileSync(path.join(OUT_DIR, `${c.id}__restormer.png`), encodePngRgb(hwcToRgbU8(restHwc), c.w, c.h));
    fs.writeFileSync(path.join(OUT_DIR, `${c.id}__unsharp.png`), encodePngRgb(hwcToRgbU8(unsharp), c.w, c.h));
  }

  // Near-sharp: feed clean landscape as "blurred" input
  const sharpId = 'synth_landscape_defocus_r3';
  const sharpRel = `clean/${sharpId}.f32`;
  if (fs.existsSync(path.join(QUALITY, sharpRel))) {
    console.log(`\n== near_sharp (${sharpId} clean→Restormer) ==`);
    const cleanHwc = readF32Hwc(sharpRel, 256, 256);
    const nchw = hwcToNchw(cleanHwc, 256, 256);
    const rest = await runRestormer(restSession, ort, nchw, 256, 256);
    const restHwc = clamp01(nchwToHwc(rest.nchw, 256, 256));
    const row = {
      id: 'near_sharp_landscape',
      kind: 'near_sharp',
      size: [256, 256],
      blur: { psnr: 99, ssim: 1 },
      restormer: {
        psnr: round(psnrRGB(restHwc, cleanHwc, 256, 256), 3),
        ssim: round(ssimRGB(restHwc, cleanHwc, 256, 256), 4),
        edge: round(edgeScore(restHwc, cleanHwc, 256, 256), 4),
        inferMs: round(rest.ms, 1),
        deltaPsnr: round(psnrRGB(restHwc, cleanHwc, 256, 256) - 99, 3),
        meanAbsVsInput: round(
          (() => {
            let s = 0;
            for (let i = 0; i < restHwc.length; i += 1) s += Math.abs(restHwc[i] - cleanHwc[i]);
            return s / restHwc.length;
          })(),
          5
        ),
      },
      unsharp: null,
      nafnet: null,
    };
    report.cases.push(row);
    console.log(`  Restormer vs sharp PSNR ${row.restormer.psnr} meanAbs ${row.restormer.meanAbsVsInput}`);
    fs.writeFileSync(
      path.join(OUT_DIR, 'near_sharp_landscape__restormer.png'),
      encodePngRgb(hwcToRgbU8(restHwc), 256, 256)
    );
  }

  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2));
  console.log(`\nWrote ${OUT_JSON} (${report.cases.length} cases)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
