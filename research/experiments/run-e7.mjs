/**
 * LumaTrace Chapter 4 — E7 performance benchmark through the production UI.
 *
 * Does not call enhancement methods from Node.
 * Cold and warm runs are stored separately.
 * Peak memory is left empty: readiness found no reliable peak measurement.
 *
 *   node research/experiments/run-e7.mjs
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import os from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import {
  MANIFEST_PATH,
  ROOT,
  ensurePlaywright,
  loadJson,
  pythonCmd,
  startDevServer,
  writeCsv,
  writeJson,
} from './browser_harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const E7 = path.join(__dirname, 'E7');
const INPUT_DIR = path.join(E7, 'inputs');
const INPUT_MANIFEST = path.join(E7, 'input_manifest.json');
const RESULTS_JSON = path.join(E7, 'results.json');
const RESULTS_CSV = path.join(E7, 'results.csv');
const EVIDENCE_JSON = path.join(E7, 'evidence.json');
const SESSION_JSON = path.join(E7, 'session.json');
const INTEGRITY_JSON = path.join(E7, 'integrity_snapshot.json');
const UI_DIR = path.join(E7, 'ui_evidence');

const WARM_RUNS = 3;
const OPENCV_TIMEOUT_MS = 900000;
const AI_TIMEOUT_MS = 660000;

const POINTS = [
  {
    point_id: 'clahe_1024',
    method: 'clahe',
    input_file: 'forest_road_1024.png',
    input_width: 1024,
    input_height: 1024,
    output_width: 1024,
    output_height: 1024,
    parameters: { clipLimit: 2, tileGridSize: 8 },
    timeout_ms: OPENCV_TIMEOUT_MS,
  },
  {
    point_id: 'clahe_2048',
    method: 'clahe',
    input_file: 'forest_road_2048.png',
    input_width: 2048,
    input_height: 2048,
    output_width: 2048,
    output_height: 2048,
    parameters: { clipLimit: 2, tileGridSize: 8 },
    timeout_ms: OPENCV_TIMEOUT_MS,
  },
  {
    point_id: 'bilateral_1024',
    method: 'bilateral-filter',
    input_file: 'forest_road_1024.png',
    input_width: 1024,
    input_height: 1024,
    output_width: 1024,
    output_height: 1024,
    parameters: { diameter: 5, sigmaColor: 50, sigmaSpace: 50 },
    timeout_ms: OPENCV_TIMEOUT_MS,
  },
  {
    point_id: 'bilateral_2048',
    method: 'bilateral-filter',
    input_file: 'forest_road_2048.png',
    input_width: 2048,
    input_height: 2048,
    output_width: 2048,
    output_height: 2048,
    parameters: { diameter: 5, sigmaColor: 50, sigmaSpace: 50 },
    timeout_ms: OPENCV_TIMEOUT_MS,
  },
  {
    point_id: 'upscale_256',
    method: 'ai-upscale-x4',
    input_file: 'forest_road_256.png',
    input_width: 256,
    input_height: 256,
    output_width: 1024,
    output_height: 1024,
    parameters: {},
    timeout_ms: AI_TIMEOUT_MS,
  },
  {
    point_id: 'upscale_512',
    method: 'ai-upscale-x4',
    input_file: 'forest_road_512.png',
    input_width: 512,
    input_height: 512,
    output_width: 2048,
    output_height: 2048,
    parameters: {},
    timeout_ms: AI_TIMEOUT_MS,
  },
  {
    point_id: 'upscale_1024',
    method: 'ai-upscale-x4',
    input_file: 'forest_road_1024.png',
    input_width: 1024,
    input_height: 1024,
    output_width: 4096,
    output_height: 4096,
    parameters: {},
    timeout_ms: AI_TIMEOUT_MS,
  },
  {
    point_id: 'nafnet_512',
    method: 'ai-deblur-nafnet-gopro-w32',
    input_file: 'forest_road_512.png',
    input_width: 512,
    input_height: 512,
    output_width: 512,
    output_height: 512,
    parameters: {},
    timeout_ms: AI_TIMEOUT_MS,
  },
  {
    point_id: 'nafnet_748',
    method: 'ai-deblur-nafnet-gopro-w32',
    input_file: 'forest_road_748.png',
    input_width: 748,
    input_height: 748,
    output_width: 748,
    output_height: 748,
    parameters: {},
    timeout_ms: AI_TIMEOUT_MS,
  },
  {
    point_id: 'nafnet_1024',
    method: 'ai-deblur-nafnet-gopro-w32',
    input_file: 'forest_road_1024.png',
    input_width: 1024,
    input_height: 1024,
    output_width: 1024,
    output_height: 1024,
    parameters: {},
    timeout_ms: AI_TIMEOUT_MS,
  },
];

const RESULT_FIELDS = [
  'record_id',
  'point_id',
  'method',
  'parameters',
  'input_file',
  'input_width',
  'input_height',
  'output_width',
  'output_height',
  'run_type',
  'run_number',
  'attempt',
  'wall_ms',
  'engine_duration_ms',
  'init_ms',
  'inference_ms',
  'peak_memory_bytes',
  'status',
  'error',
  'started_at',
  'finished_at',
];

const PRODUCTION_FILES = [
  'package.json',
  'frontend/index.html',
  'frontend/js/app.js',
  'core/engine.js',
  'core/methods/clahe.js',
  'core/methods/bilateral-filter.js',
  'core/methods/super-resolution.js',
  'core/methods/nafnet-deblur.js',
  'core/adapters/nafnet-deblur-adapter.js',
  'core/adapters/super-resolution-tiling.js',
  'core/quality/nafnet-quality-gates.js',
  'vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx',
];

function sha256File(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function slotId(pointId, runType, runNumber) {
  return `${pointId}::${runType}::${runNumber}`;
}

function recordId(pointId, runType, runNumber, attempt) {
  return `${slotId(pointId, runType, runNumber)}::a${attempt}`;
}

function slotComplete(results, pointId, runType, runNumber) {
  const prefix = `${slotId(pointId, runType, runNumber)}::`;
  return results.some(
    (r) =>
      String(r.record_id || '').startsWith(prefix) &&
      (r.status === 'ok' || r.status === 'rejected') &&
      r.protocol_valid !== false
  );
}

function nextAttempt(results, pointId, runType, runNumber) {
  const prefix = `${slotId(pointId, runType, runNumber)}::`;
  const attempts = results
    .filter((r) => String(r.record_id || '').startsWith(prefix))
    .map((r) => Number(r.attempt) || 0);
  return (attempts.length ? Math.max(...attempts) : 0) + 1;
}

function pointComplete(results, point) {
  if (!slotComplete(results, point.point_id, 'cold', 1)) return false;
  for (let n = 1; n <= WARM_RUNS; n += 1) {
    if (!slotComplete(results, point.point_id, 'warm', n)) return false;
  }
  return true;
}

function persist(results, evidence) {
  writeJson(RESULTS_JSON, results);
  writeCsv(
    RESULTS_CSV,
    RESULT_FIELDS,
    results.map((record) => {
      const row = {};
      for (const key of RESULT_FIELDS) {
        const value = record[key];
        row[key] = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : value;
      }
      return row;
    })
  );
  writeJson(EVIDENCE_JSON, evidence);
}

function snapshotIntegrity() {
  const files = [
    path.join(__dirname, 'E1', 'results.json'),
    path.join(__dirname, 'E2', 'results.json'),
    path.join(__dirname, 'E3', 'results.json'),
    path.join(__dirname, 'E4', 'results.json'),
    path.join(__dirname, 'E5', 'results.json'),
    path.join(__dirname, 'E6', 'results.json'),
    MANIFEST_PATH,
    INPUT_MANIFEST,
    ...PRODUCTION_FILES.map((rel) => path.join(ROOT, rel)),
  ];
  const snapshot = { created_at: new Date().toISOString(), files: {} };
  for (const filePath of files) {
    snapshot.files[path.relative(ROOT, filePath).replace(/\\/g, '/')] = {
      exists: fs.existsSync(filePath),
      sha256: sha256File(filePath),
      bytes: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0,
    };
  }
  const dataDir = path.join(ROOT, 'research', 'data');
  const dataFiles = fs.readdirSync(dataDir).filter((n) => n.toLowerCase().endsWith('.png')).sort();
  snapshot.data_png_count = dataFiles.length;
  snapshot.data_png_sha256 = {};
  for (const name of dataFiles) snapshot.data_png_sha256[name] = sha256File(path.join(dataDir, name));
  const inputManifest = JSON.parse(fs.readFileSync(INPUT_MANIFEST, 'utf8'));
  snapshot.e7_inputs = {};
  for (const row of inputManifest.inputs) {
    snapshot.e7_inputs[row.file] = sha256File(path.join(INPUT_DIR, row.file));
  }
  return snapshot;
}

function classifyAiProgress(log, doneAt, method) {
  const events = Array.isArray(log) ? log : [];
  const stamp = (pred) => {
    const hit = events.find((e) => pred(String(e.text || '')));
    return hit && Number.isFinite(hit.t) ? hit.t : null;
  };
  const tInit = stamp((text) => text.includes('ініціалізац'));
  const tInfer =
    method === 'ai-upscale-x4'
      ? stamp((text) => text.includes('фрагмент'))
      : stamp((text) => text.includes('інференс'));
  const end = Number.isFinite(doneAt) ? doneAt : null;
  let initMs = null;
  let inferMs = null;
  if (tInit != null && tInfer != null && tInfer >= tInit) initMs = Math.round(tInfer - tInit);
  if (tInfer != null && end != null && end >= tInfer) inferMs = Math.round(end - tInfer);
  return { init_ms: initMs, inference_ms: inferMs, progress_log: events };
}

function classifyOpenCv(log, doneAt) {
  const events = Array.isArray(log) ? log : [];
  const load = events.find((e) => /OpenCV|Завантаження|Ініціалізація OpenCV/i.test(String(e.text || '')));
  const proc = events.find((e) => String(e.text || '').includes('Обробка'));
  let initMs = null;
  if (load && proc && Number.isFinite(load.t) && Number.isFinite(proc.t) && proc.t >= load.t) {
    initMs = Math.round(proc.t - load.t);
  } else if (load && Number.isFinite(doneAt) && Number.isFinite(load.t) && !proc) {
    initMs = null;
  }
  return { init_ms: initMs, inference_ms: null, status_log: events };
}

async function getState(page) {
  return page.evaluate(() => window.LumaTraceApp.getState());
}

async function ensureFrontend(page, baseUrl) {
  await page.goto(`${baseUrl}/frontend/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.LumaTrace && window.LumaTraceApp, null, { timeout: 30000 });
}

async function setRange(page, selector, value) {
  await page.$eval(
    selector,
    (el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    value
  );
}

async function uploadInput(page, point) {
  const filePath = path.join(INPUT_DIR, point.input_file);
  const stem = path.basename(point.input_file, '.png');
  await page.click('button.nav-btn[data-page="upload"]');
  // Re-selecting the same path does not fire change unless the input is cleared first.
  await page.setInputFiles('#file-input', []);
  await page.setInputFiles('#file-input', filePath);
  await page.waitForFunction(
    (args) => {
      const s = window.LumaTraceApp.getState();
      return s.hasOriginal && s.imageName === args.stem && s.width === args.w && s.height === args.h && !s.hasProcessed;
    },
    { stem, w: point.input_width, h: point.input_height },
    { timeout: 30000 }
  );
}

async function configureMethod(page, point) {
  await page.click('button.nav-btn[data-page="methods"]');
  await page.click(`.method[data-method="${point.method}"]`);
  if (point.method === 'clahe') {
    await setRange(page, '#clip-limit', point.parameters.clipLimit);
    await setRange(page, '#tile-grid-size', point.parameters.tileGridSize);
  } else if (point.method === 'bilateral-filter') {
    await setRange(page, '#bilateral-diameter', point.parameters.diameter);
    await setRange(page, '#bilateral-sigma-color', point.parameters.sigmaColor);
    await setRange(page, '#bilateral-sigma-space', point.parameters.sigmaSpace);
  }
  const state = await getState(page);
  if (state.selectedMethod !== point.method) {
    throw new Error(`UI selected ${state.selectedMethod}, expected ${point.method}`);
  }
  if (state.width !== point.input_width || state.height !== point.input_height) {
    throw new Error(`UI size ${state.width}x${state.height}, expected ${point.input_width}x${point.input_height}`);
  }
  if (point.method === 'clahe') {
    if (state.claheParams.clipLimit !== point.parameters.clipLimit || state.claheParams.tileGridSize !== point.parameters.tileGridSize) {
      throw new Error(`CLAHE params ${JSON.stringify(state.claheParams)}`);
    }
  }
  if (point.method === 'bilateral-filter') {
    const p = state.bilateralParams || {};
    if (p.diameter !== point.parameters.diameter || p.sigmaColor !== point.parameters.sigmaColor || p.sigmaSpace !== point.parameters.sigmaSpace) {
      throw new Error(`Bilateral params ${JSON.stringify(p)}`);
    }
  }
  return state;
}

async function applyAndWait(page, point) {
  await page.evaluate(() => {
    window.__e7Progress = [];
    window.__e7Status = [];
    window.__e7DoneAt = null;
  });
  const genBefore = (await getState(page)).processGeneration;
  const t0 = Date.now();
  await page.click('#apply-method');
  try {
    await page.waitForFunction(
      (prevGen) => {
        const progressIds = ['ai-upscale-progress-text', 'ai-deblur-progress-text'];
        for (const id of progressIds) {
          const el = document.getElementById(id);
          const text = el ? el.textContent : '';
          const log = window.__e7Progress || (window.__e7Progress = []);
          if (text && (!log.length || log[log.length - 1].text !== text)) log.push({ t: performance.now(), text });
        }
        const statusEl = document.getElementById('status-text');
        const statusText = statusEl ? statusEl.textContent : '';
        const statusLog = window.__e7Status || (window.__e7Status = []);
        if (statusText && (!statusLog.length || statusLog[statusLog.length - 1].text !== statusText)) {
          statusLog.push({ t: performance.now(), text: statusText });
        }
        const s = window.LumaTraceApp.getState();
        if (s.processGeneration <= prevGen) return false;
        if (s.processing) return false;
        if (window.__e7DoneAt == null) window.__e7DoneAt = performance.now();
        if (s.lastResultOk === true && s.hasProcessed) return true;
        if (s.statusMode === 'error') return true;
        return false;
      },
      genBefore,
      { timeout: point.timeout_ms, polling: 100 }
    );
  } catch (err) {
    const wallMs = Date.now() - t0;
    const after = await getState(page).catch(() => null);
    const error = new Error(`timeout or wait failed: ${err.message}`);
    error.timeout = true;
    error.wall_ms = wallMs;
    error.after = after;
    throw error;
  }
  return { wallMs: Date.now() - t0, doneAt: await page.evaluate(() => window.__e7DoneAt) };
}

async function runOne(page, point, runType, runNumber, attempt) {
  const id = recordId(point.point_id, runType, runNumber, attempt);
  const startedAt = new Date().toISOString();
  const evidence = {
    record_id: id,
    point_id: point.point_id,
    method: point.method,
    parameters: point.parameters,
    input_file: point.input_file,
    run_type: runType,
    run_number: runNumber,
    attempt,
    started_at: startedAt,
    ui: true,
  };

  await uploadInput(page, point);
  const before = await configureMethod(page, point);
  evidence.beforeApply = {
    selectedMethod: before.selectedMethod,
    width: before.width,
    height: before.height,
    claheParams: before.claheParams,
    bilateralParams: before.bilateralParams,
    aiSizeText: before.aiSizeText,
    aiDeblurSizeText: before.aiDeblurSizeText,
  };

  let timed;
  try {
    timed = await applyAndWait(page, point);
  } catch (err) {
    const shot = `${id.replace(/[:]/g, '_')}__ui.png`;
    await page.screenshot({ path: path.join(UI_DIR, shot), fullPage: true }).catch(() => {});
    evidence.ui_screenshot = `ui_evidence/${shot}`;
    evidence.afterApply = err.after || null;
    evidence.finished_at = new Date().toISOString();
    return {
      record: baseRecord(point, runType, runNumber, attempt, {
        wall_ms: err.wall_ms == null ? null : err.wall_ms,
        status: err.timeout ? 'timeout' : 'failed',
        error: err.message,
        started_at: startedAt,
        finished_at: evidence.finished_at,
      }),
      evidence,
    };
  }

  const after = await getState(page);
  const logs = await page.evaluate(() => ({
    progress: window.__e7Progress || [],
    status: window.__e7Status || [],
    doneAt: window.__e7DoneAt,
  }));
  const split =
    point.method === 'clahe' || point.method === 'bilateral-filter'
      ? classifyOpenCv(logs.status, logs.doneAt)
      : classifyAiProgress(logs.progress, logs.doneAt, point.method);
  const shot = `${id.replace(/[:]/g, '_')}__ui.png`;
  fs.mkdirSync(UI_DIR, { recursive: true });
  await page.screenshot({ path: path.join(UI_DIR, shot), fullPage: true });
  evidence.ui_screenshot = `ui_evidence/${shot}`;
  evidence.progress = split;
  evidence.afterApply = {
    selectedMethod: after.selectedMethod,
    lastResultOk: after.lastResultOk,
    hasProcessed: after.hasProcessed,
    processedWidth: after.processedWidth,
    processedHeight: after.processedHeight,
    lastDurationMs: after.lastDurationMs,
    toastText: after.toastText,
    statusMode: after.statusMode,
    statusText: after.statusText,
    width: after.width,
    height: after.height,
  };
  evidence.finished_at = new Date().toISOString();

  const toast = String(after.toastText || '');
  const engine = typeof after.lastDurationMs === 'number' && Number.isFinite(after.lastDurationMs) ? after.lastDurationMs : null;

  if (after.statusMode === 'error' && toast.includes('NAFNET_QUALITY_REJECTED')) {
    return {
      record: baseRecord(point, runType, runNumber, attempt, {
        wall_ms: timed.wallMs,
        engine_duration_ms: engine,
        init_ms: split.init_ms,
        inference_ms: split.inference_ms,
        status: 'rejected',
        error: 'NAFNET_QUALITY_REJECTED',
        started_at: startedAt,
        finished_at: evidence.finished_at,
      }),
      evidence,
    };
  }

  if (after.statusMode === 'error' || after.lastResultOk !== true || !after.hasProcessed) {
    return {
      record: baseRecord(point, runType, runNumber, attempt, {
        wall_ms: timed.wallMs,
        engine_duration_ms: engine,
        init_ms: split.init_ms,
        inference_ms: split.inference_ms,
        status: 'failed',
        error: toast || after.statusText || 'processing failed',
        started_at: startedAt,
        finished_at: evidence.finished_at,
      }),
      evidence,
    };
  }

  if (after.processedWidth !== point.output_width || after.processedHeight !== point.output_height) {
    return {
      record: baseRecord(point, runType, runNumber, attempt, {
        wall_ms: timed.wallMs,
        engine_duration_ms: engine,
        init_ms: split.init_ms,
        inference_ms: split.inference_ms,
        output_width: after.processedWidth,
        output_height: after.processedHeight,
        status: 'failed',
        error: `output ${after.processedWidth}x${after.processedHeight}, expected ${point.output_width}x${point.output_height}`,
        started_at: startedAt,
        finished_at: evidence.finished_at,
      }),
      evidence,
    };
  }

  return {
    record: baseRecord(point, runType, runNumber, attempt, {
      output_width: after.processedWidth,
      output_height: after.processedHeight,
      wall_ms: timed.wallMs,
      engine_duration_ms: engine,
      init_ms: split.init_ms,
      inference_ms: split.inference_ms,
      status: 'ok',
      error: '',
      started_at: startedAt,
      finished_at: evidence.finished_at,
    }),
    evidence,
  };
}

function baseRecord(point, runType, runNumber, attempt, extra) {
  return {
    record_id: recordId(point.point_id, runType, runNumber, attempt),
    point_id: point.point_id,
    method: point.method,
    parameters: point.parameters,
    input_file: point.input_file,
    input_width: point.input_width,
    input_height: point.input_height,
    output_width: extra.output_width == null ? null : extra.output_width,
    output_height: extra.output_height == null ? null : extra.output_height,
    run_type: runType,
    run_number: runNumber,
    attempt,
    wall_ms: extra.wall_ms == null ? null : extra.wall_ms,
    engine_duration_ms: extra.engine_duration_ms == null ? null : extra.engine_duration_ms,
    init_ms: extra.init_ms == null ? null : extra.init_ms,
    inference_ms: extra.inference_ms == null ? null : extra.inference_ms,
    peak_memory_bytes: null,
    status: extra.status,
    error: extra.error || '',
    started_at: extra.started_at,
    finished_at: extra.finished_at,
  };
}

function precheck() {
  const manifest = JSON.parse(fs.readFileSync(INPUT_MANIFEST, 'utf8'));
  if (POINTS.length !== 10) throw new Error(`expected 10 points, got ${POINTS.length}`);
  for (const point of POINTS) {
    const row = manifest.inputs.find((item) => item.file === point.input_file);
    if (!row) throw new Error(`manifest missing ${point.input_file}`);
    if (row.width !== point.input_width || row.height !== point.input_height) {
      throw new Error(`manifest size mismatch for ${point.input_file}`);
    }
    const filePath = path.join(INPUT_DIR, point.input_file);
    if (!fs.existsSync(filePath)) throw new Error(`missing input ${filePath}`);
    const digest = sha256File(filePath);
    if (digest !== row.sha256) throw new Error(`hash mismatch for ${point.input_file}`);
  }
}

async function main() {
  precheck();
  fs.mkdirSync(UI_DIR, { recursive: true });
  if (!fs.existsSync(INTEGRITY_JSON)) writeJson(INTEGRITY_JSON, snapshotIntegrity());

  const session = {
    started_at: new Date().toISOString(),
    hostname: os.hostname(),
    platform: os.platform(),
    release: os.release(),
    cpus: os.cpus().map((c) => c.model)[0] || '',
    logical_cpus: os.cpus().length,
    total_mem_bytes: os.totalmem(),
    free_mem_bytes: os.freemem(),
    node: process.version,
    warm_runs: WARM_RUNS,
    peak_memory: 'unavailable',
    peak_memory_reason:
      'Readiness found performance.memory quantized, CDP limited to JS heap, and unfiltered Chrome process totals unreliable. Peak memory left empty.',
  };
  writeJson(SESSION_JSON, session);

  let results = loadJson(RESULTS_JSON, []);
  if (!Array.isArray(results)) results = [];
  let evidence = loadJson(EVIDENCE_JSON, []);
  if (!Array.isArray(evidence)) evidence = [];

  const pending = POINTS.filter((point) => !pointComplete(results, point));
  console.log(`E7: ${POINTS.length} points, ${pending.length} incomplete`);
  if (!pending.length) {
    console.log('All planned slots already complete');
  } else {
    const { server, baseUrl } = await startDevServer();
    const probe = await fetch(`${baseUrl}/frontend/`);
    if (!probe.ok) throw new Error(`dev server HTTP ${probe.status}`);
    console.log('dev server', baseUrl);
    const playwright = await ensurePlaywright();
    const browser = await playwright.chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    const page = await context.newPage();

    try {
      for (const point of POINTS) {
        if (pointComplete(results, point)) {
          console.log(`[RESUME] skip ${point.point_id}`);
          continue;
        }
        console.log(`[POINT] ${point.point_id}`);
        await ensureFrontend(page, baseUrl);

        const jobs = [];
        if (!slotComplete(results, point.point_id, 'cold', 1)) jobs.push({ runType: 'cold', runNumber: 1 });
        else {
          const warmMissing = [];
          for (let n = 1; n <= WARM_RUNS; n += 1) {
            if (!slotComplete(results, point.point_id, 'warm', n)) warmMissing.push(n);
          }
          if (warmMissing.length) jobs.push({ runType: 'resume_warmup', runNumber: 1 });
        }
        for (let n = 1; n <= WARM_RUNS; n += 1) {
          if (!slotComplete(results, point.point_id, 'warm', n)) jobs.push({ runType: 'warm', runNumber: n });
        }

        for (const job of jobs) {
          const attempt = nextAttempt(results, point.point_id, job.runType, job.runNumber);
          console.log(`[RUN] ${point.point_id} ${job.runType} ${job.runNumber} attempt ${attempt}`);
          let outcome;
          try {
            outcome = await runOne(page, point, job.runType, job.runNumber, attempt);
          } catch (err) {
            outcome = {
              record: baseRecord(point, job.runType, job.runNumber, attempt, {
                status: 'failed',
                error: err && err.message ? err.message : String(err),
                started_at: new Date().toISOString(),
                finished_at: new Date().toISOString(),
              }),
              evidence: {
                record_id: recordId(point.point_id, job.runType, job.runNumber, attempt),
                point_id: point.point_id,
                method: point.method,
                error: err && err.message ? err.message : String(err),
                ui: true,
              },
            };
            await ensureFrontend(page, baseUrl);
          }
          results.push(outcome.record);
          evidence.push(outcome.evidence);
          persist(results, evidence);
          console.log(
            `[${outcome.record.status.toUpperCase()}] ${outcome.record.record_id} wall=${outcome.record.wall_ms} engine=${outcome.record.engine_duration_ms} init=${outcome.record.init_ms}`
          );
          if (outcome.record.status !== 'ok' && outcome.record.status !== 'rejected') {
            console.error(`[STOP SERIES] ${point.point_id} after ${outcome.record.record_id}`);
            await ensureFrontend(page, baseUrl);
            break;
          }
        }
      }
    } finally {
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  const analysis = spawnSync(pythonCmd(), ['-u', path.join(__dirname, 'analyze_e7.py')], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: 'inherit',
  });
  if (analysis.status) process.exitCode = 1;

  const incomplete = POINTS.filter((point) => !pointComplete(results, point));
  if (incomplete.length) {
    console.error(`Incomplete points: ${incomplete.map((p) => p.point_id).join(', ')}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
