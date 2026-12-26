/**
 * LumaTrace Chapter 4 — E6 AI Deblurring (NAFNet) through the production UI.
 *
 * Does not call the NAFNet adapter or worker from Node.
 * PSNR/SSIM are vs the matching pristine crop only.
 * Quality-gate rejection is a completed outcome with no exported PNG.
 *
 *   node research/experiments/run-e6.mjs --pilot
 *   node research/experiments/run-e6.mjs
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import {
  DATA_DIR,
  MANIFEST_PATH,
  ROOT,
  ensurePlaywright,
  loadJson,
  parseNumber,
  pythonCmd,
  sampleMeanStd,
  scoreAgainstReference,
  startDevServer,
  writeCsv,
  writeJson,
} from './browser_harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PILOT = process.argv.includes('--pilot');
const E6_ROOT = path.join(__dirname, 'E6');
const OUT_DIR = PILOT ? path.join(E6_ROOT, 'pilot') : E6_ROOT;
const RESTORED_DIR = path.join(OUT_DIR, 'restored');
const UI_DIR = path.join(OUT_DIR, 'ui_evidence');
const RESULTS_JSON = path.join(OUT_DIR, 'results.json');
const RESULTS_CSV = path.join(OUT_DIR, 'results.csv');
const EVIDENCE_JSON = path.join(OUT_DIR, 'evidence.json');
const SUMMARY_JSON = path.join(OUT_DIR, 'summary.json');
const SUMMARY_CSV = path.join(OUT_DIR, 'summary.csv');
const INTEGRITY_JSON = path.join(OUT_DIR, 'integrity_snapshot.json');

const APPLY_TIMEOUT_MS = 660000;
const UI_METHOD = 'ai-deblur-nafnet-gopro-w32';
const TAGS = ['motion15', 'motion25', 'defocus3'];
const PILOT_STEM = 'Aerial_view_of_a_forest_road_(Unsplash)';
const PILOT_SOURCES = [
  `${PILOT_STEM}__motion15.png`,
  `${PILOT_STEM}__motion25.png`,
  `${PILOT_STEM}__defocus3.png`,
  `${PILOT_STEM}.png`,
];

const PRODUCTION_FILES = [
  'package.json',
  'frontend/index.html',
  'frontend/js/app.js',
  'core/engine.js',
  'core/methods/nafnet-deblur.js',
  'core/adapters/nafnet-deblur-adapter.js',
  'core/quality/nafnet-quality-gates.js',
  'core/workers/nafnet-deblur.worker.js',
  'core/workers/nafnet-worker-core.js',
  'core/workers/nafnet-deblur-client.js',
  'vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx',
  'vendor/models/nafnet-gopro-w32/SHA256SUMS',
];

const RESULT_FIELDS = [
  'record_id',
  'method',
  'source_image',
  'reference_image',
  'degradation',
  'status',
  'quality_gate',
  'error_code',
  'input_width',
  'input_height',
  'output_width',
  'output_height',
  'output_format',
  'baseline_psnr_db',
  'baseline_ssim',
  'psnr_db',
  'ssim',
  'delta_psnr_db',
  'delta_ssim',
  'baseline_rms_contrast',
  'rms_contrast',
  'delta_rms_contrast',
  'baseline_immerkaer_sigma',
  'immerkaer_sigma',
  'delta_immerkaer_sigma',
  'baseline_tenengrad',
  'tenengrad',
  'delta_tenengrad',
  'baseline_p5_p95_span',
  'p5_p95_span',
  'delta_p5_p95_span',
  'baseline_near_black_pct',
  'near_black_pct',
  'baseline_near_white_pct',
  'near_white_pct',
  'wall_ms',
  'engine_duration_ms',
  'init_stage_ms',
  'inference_stage_ms',
  'cold_start',
  'export_file',
  'error',
];

function sha256File(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function recordId(source) {
  return `${path.basename(source, '.png')}::${UI_METHOD}`;
}

function rowFromRecord(record) {
  const row = {};
  for (const key of RESULT_FIELDS) {
    const value = record[key];
    row[key] = value == null ? '' : value;
  }
  return row;
}

function classifyProgress(log, doneAt) {
  const events = Array.isArray(log) ? log : [];
  const stamp = (pred) => {
    const hit = events.find((e) => pred(String(e.text || '')));
    return hit && Number.isFinite(hit.t) ? hit.t : null;
  };
  const t0 = events.length && Number.isFinite(events[0].t) ? events[0].t : null;
  const tInit = stamp((text) => text.includes('ініціалізац'));
  const tPrep = stamp((text) => text.includes('підготовка'));
  const tInfer = stamp((text) => text.includes('інференс'));
  const tDone = stamp((text) => text.includes('готово'));
  const end = tDone != null ? tDone : Number.isFinite(doneAt) ? doneAt : null;
  const initStart = tInit != null ? tInit : t0;
  let initMs = null;
  let inferMs = null;
  const inferStart = tInfer != null ? tInfer : tPrep;
  if (initStart != null && inferStart != null && inferStart >= initStart) initMs = inferStart - initStart;
  else if (initStart != null && end != null && inferStart == null && end >= initStart) initMs = end - initStart;
  if (tInfer != null && end != null && end >= tInfer) inferMs = end - tInfer;
  return {
    init_stage_ms: initMs == null ? null : Math.round(initMs),
    inference_stage_ms: inferMs == null ? null : Math.round(inferMs),
    saw_initialize: tInit != null,
    saw_preprocess: tPrep != null,
    saw_inference: tInfer != null,
    saw_complete: tDone != null || Number.isFinite(doneAt),
    inference_end: tDone != null ? 'progress-complete' : Number.isFinite(doneAt) ? 'processing-done' : null,
    progress_log: events,
  };
}

function persist(results, evidence) {
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  fs.mkdirSync(UI_DIR, { recursive: true });
  writeJson(RESULTS_JSON, results);
  writeCsv(RESULTS_CSV, RESULT_FIELDS, results.map(rowFromRecord));
  writeJson(EVIDENCE_JSON, evidence);
  writeSummary(results);
}

function writeSummary(results) {
  const groups = PILOT ? ['motion15', 'motion25', 'defocus3', 'pristine', 'all'] : [...TAGS, 'all'];
  const rows = [];
  for (const group of groups) {
    const chunk = results.filter((r) => group === 'all' || r.degradation === group);
    const accepted = chunk.filter((r) => r.status === 'ok');
    const rejected = chunk.filter((r) => r.status === 'rejected');
    const failed = chunk.filter((r) => r.status === 'failed');
    const scored = accepted.filter((r) => parseNumber(r.psnr_db) != null);
    const psnr = sampleMeanStd(scored.map((r) => parseNumber(r.psnr_db)));
    const ssim = sampleMeanStd(scored.map((r) => parseNumber(r.ssim)));
    const dPsnr = sampleMeanStd(scored.map((r) => parseNumber(r.delta_psnr_db)));
    const dSsim = sampleMeanStd(scored.map((r) => parseNumber(r.delta_ssim)));
    const wall = sampleMeanStd(
      chunk.filter((r) => r.status === 'ok' || r.status === 'rejected').map((r) => parseNumber(r.wall_ms))
    );
    rows.push({
      group,
      n: chunk.length,
      n_accepted: accepted.length,
      n_rejected: rejected.length,
      n_failed: failed.length,
      psnr_mean: psnr.mean,
      psnr_std: psnr.n > 1 ? psnr.std : '',
      psnr_n: psnr.n,
      ssim_mean: ssim.mean,
      ssim_std: ssim.n > 1 ? ssim.std : '',
      ssim_n: ssim.n,
      delta_psnr_mean: dPsnr.mean,
      delta_psnr_std: dPsnr.n > 1 ? dPsnr.std : '',
      delta_ssim_mean: dSsim.mean,
      delta_ssim_std: dSsim.n > 1 ? dSsim.std : '',
      wall_ms_mean: wall.mean,
      wall_ms_std: wall.n > 1 ? wall.std : '',
      wall_ms_n: wall.n,
    });
  }
  writeJson(SUMMARY_JSON, rows);
  writeCsv(
    SUMMARY_CSV,
    [
      'group',
      'n',
      'n_accepted',
      'n_rejected',
      'n_failed',
      'psnr_mean',
      'psnr_std',
      'psnr_n',
      'ssim_mean',
      'ssim_std',
      'ssim_n',
      'delta_psnr_mean',
      'delta_psnr_std',
      'delta_ssim_mean',
      'delta_ssim_std',
      'wall_ms_mean',
      'wall_ms_std',
      'wall_ms_n',
    ],
    rows.map((row) => {
      const out = { ...row };
      for (const key of Object.keys(out)) {
        if (typeof out[key] === 'number' && !Number.isInteger(out[key])) out[key] = out[key].toFixed(6);
      }
      return out;
    })
  );
  return rows;
}

function snapshotIntegrity() {
  const files = [
    path.join(__dirname, 'E1', 'results.json'),
    path.join(__dirname, 'E2', 'results.json'),
    path.join(__dirname, 'E3', 'results.json'),
    path.join(__dirname, 'E4', 'results.json'),
    path.join(__dirname, 'E5', 'results.json'),
    MANIFEST_PATH,
    ...PRODUCTION_FILES.map((rel) => path.join(ROOT, rel)),
  ];
  const snapshot = { created_at: new Date().toISOString(), python: pythonCmd(), files: {} };
  for (const filePath of files) {
    snapshot.files[path.relative(ROOT, filePath).replace(/\\/g, '/')] = {
      exists: fs.existsSync(filePath),
      sha256: sha256File(filePath),
      bytes: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0,
    };
  }
  const dataFiles = fs.readdirSync(DATA_DIR).filter((n) => n.toLowerCase().endsWith('.png')).sort();
  snapshot.data_png_count = dataFiles.length;
  snapshot.data_png_sha256 = {};
  for (const name of dataFiles) snapshot.data_png_sha256[name] = sha256File(path.join(DATA_DIR, name));
  return snapshot;
}

function tagOf(filename) {
  if (filename.endsWith('__motion15.png')) return 'motion15';
  if (filename.endsWith('__motion25.png')) return 'motion25';
  if (filename.endsWith('__defocus3.png')) return 'defocus3';
  return 'pristine';
}

function buildSources(manifest) {
  const rows = (manifest.degradations || []).filter((row) => TAGS.includes(row.tag));
  rows.sort((a, b) => {
    const tagCmp = TAGS.indexOf(a.tag) - TAGS.indexOf(b.tag);
    if (tagCmp !== 0) return tagCmp;
    return String(a.output_filename).localeCompare(String(b.output_filename), 'en');
  });
  const sources = rows.map((row) => {
    const source = row.output_filename;
    const reference = row.reference_filename;
    const sourcePath = path.join(DATA_DIR, source);
    const referencePath = path.join(DATA_DIR, reference);
    if (!fs.existsSync(sourcePath)) throw new Error(`missing source ${sourcePath}`);
    if (!fs.existsSync(referencePath)) throw new Error(`missing reference ${referencePath}`);
    if (source === reference) throw new Error(`source equals reference for ${source}`);
    return {
      source,
      stem: path.basename(source, '.png'),
      reference,
      degradation: row.tag,
      sourcePath,
      referencePath,
    };
  });
  if (!PILOT) return sources;

  const selected = [];
  for (const name of PILOT_SOURCES) {
    if (name === `${PILOT_STEM}.png`) {
      const sourcePath = path.join(DATA_DIR, name);
      if (!fs.existsSync(sourcePath)) throw new Error(`missing pristine control ${sourcePath}`);
      selected.push({
        source: name,
        stem: PILOT_STEM,
        reference: name,
        degradation: 'pristine',
        sourcePath,
        referencePath: sourcePath,
      });
      continue;
    }
    const hit = sources.find((s) => s.source === name);
    if (!hit) throw new Error(`pilot source missing: ${name}`);
    selected.push(hit);
  }
  return selected;
}

function metricFields(prefix, scored) {
  if (!scored || !scored.ok) return {};
  const out = {};
  const map = {
    rms_contrast: 'rms_contrast',
    immerkaer_sigma: 'immerkaer_sigma',
    tenengrad: 'tenengrad',
    p5_p95_span: 'p5_p95_span',
    near_black_pct: 'near_black_pct',
    near_white_pct: 'near_white_pct',
  };
  for (const [src, dest] of Object.entries(map)) {
    out[`${prefix}${dest}`] = scored[src];
  }
  return out;
}

function delta(after, before) {
  const a = parseNumber(after);
  const b = parseNumber(before);
  if (a == null || b == null) return null;
  return a - b;
}

function psnrText(scored) {
  if (!scored || !scored.ok) return null;
  if (scored.psnr_db_text === 'inf') return 'inf';
  return scored.psnr_db_text || scored.psnr_db;
}

async function getState(page) {
  return page.evaluate(() => window.LumaTraceApp.getState());
}

async function ensureFrontend(page, baseUrl) {
  await page.goto(`${baseUrl}/frontend/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.LumaTrace && window.LumaTraceApp, null, { timeout: 30000 });
}

async function uploadSource(page, src) {
  await page.click('button.nav-btn[data-page="upload"]');
  await page.setInputFiles('#file-input', src.sourcePath);
  await page.waitForFunction(
    (name) => {
      const s = window.LumaTraceApp.getState();
      return s.hasOriginal && s.imageName === name && s.width > 0 && !s.hasProcessed;
    },
    src.stem,
    { timeout: 30000 }
  );
  const uploaded = await getState(page);
  if (uploaded.width !== 1024 || uploaded.height !== 1024) {
    throw new Error(`unexpected upload size ${uploaded.width}x${uploaded.height}`);
  }
  return uploaded;
}

function baselineFor(src) {
  const scored = scoreAgainstReference(src.referencePath, src.sourcePath);
  if (!scored.ok) throw new Error(scored.error || `baseline score failed for ${src.source}`);
  if (scored.width !== 1024 || scored.height !== 1024) {
    throw new Error(`baseline size ${scored.width}x${scored.height} for ${src.source}`);
  }
  return scored;
}

async function runDeblur(page, src, coldStart, baseline) {
  const outName = `${src.stem}__${UI_METHOD}.png`;
  const restoredPath = path.join(RESTORED_DIR, outName);
  const shotName = `${src.stem}__ui.png`;
  const shotPath = path.join(UI_DIR, shotName);
  const evidence = {
    record_id: recordId(src.source),
    source_image: src.source,
    reference_image: src.reference,
    degradation: src.degradation,
    method: UI_METHOD,
    cold_start: coldStart,
    started_at: new Date().toISOString(),
    baseline,
  };

  await page.click('button.nav-btn[data-page="methods"]');
  await page.click(`.method[data-method="${UI_METHOD}"]`);
  const before = await page.evaluate(() => {
    const selected = document.querySelector('.method.selected');
    const state = window.LumaTraceApp.getState();
    const planned = window.LumaTrace.planUiEnhancementSteps('ai-deblur-nafnet-gopro-w32', {}, {});
    return {
      selectedMethodAttr: selected ? selected.getAttribute('data-method') : null,
      selectedMethod: state.selectedMethod,
      aiDeblurControlsVisible: state.aiDeblurControlsVisible,
      basicControlsVisible: state.basicControlsVisible,
      aiDeblurSizeText: state.aiDeblurSizeText,
      aiDeblurWarningVisible: state.aiDeblurWarningVisible,
      registeredMethods: state.registeredMethods,
      planned,
    };
  });
  evidence.beforeApply = before;
  if (before.selectedMethodAttr !== UI_METHOD || before.selectedMethod !== UI_METHOD) {
    throw Object.assign(new Error(`UI did not select ${UI_METHOD}`), { evidence });
  }
  if (!before.aiDeblurControlsVisible || before.basicControlsVisible) {
    throw Object.assign(new Error('AI Deblurring controls not visible'), { evidence });
  }
  const planned = before.planned && before.planned[0];
  if (!planned || planned.methodId !== UI_METHOD) {
    throw Object.assign(new Error(`planner did not map to ${UI_METHOD}`), { evidence });
  }
  if (!Array.isArray(before.registeredMethods) || !before.registeredMethods.includes(UI_METHOD)) {
    throw Object.assign(new Error('ai-deblur-nafnet-gopro-w32 is not registered'), { evidence });
  }

  await page.evaluate(() => {
    window.__e6Progress = [];
    window.__e6DoneAt = null;
  });
  const genBefore = (await getState(page)).processGeneration;
  const t0 = Date.now();
  await page.click('#apply-method');
  try {
    await page.waitForFunction(
      (prevGen) => {
        const el = document.getElementById('ai-deblur-progress-text');
        const text = el ? el.textContent : '';
        const log = window.__e6Progress || (window.__e6Progress = []);
        if (text && (!log.length || log[log.length - 1].text !== text)) {
          log.push({ t: performance.now(), text });
        }
        const s = window.LumaTraceApp.getState();
        if (s.processGeneration <= prevGen) return false;
        if (s.processing) return false;
        if (s.lastResultOk === true && s.hasProcessed) {
          if (window.__e6DoneAt == null) window.__e6DoneAt = performance.now();
          return true;
        }
        if (s.statusMode === 'error') {
          if (window.__e6DoneAt == null) window.__e6DoneAt = performance.now();
          return true;
        }
        return false;
      },
      genBefore,
      { timeout: APPLY_TIMEOUT_MS, polling: 200 }
    );
  } catch (err) {
    evidence.afterApply = await getState(page).catch(() => null);
    evidence.progress = await page.evaluate(() => window.__e6Progress || []).catch(() => []);
    throw Object.assign(new Error(`apply timed out: ${err.message}`), { evidence, wall_ms: Date.now() - t0 });
  }
  const wallMs = Date.now() - t0;
  const after = await getState(page);
  const progressBundle = await page.evaluate(() => ({
    log: window.__e6Progress || [],
    doneAt: window.__e6DoneAt,
  }));
  const progress = classifyProgress(progressBundle.log, progressBundle.doneAt);
  fs.mkdirSync(UI_DIR, { recursive: true });
  await page.screenshot({ path: shotPath, fullPage: true });
  evidence.ui_screenshot = `ui_evidence/${shotName}`;
  evidence.progress = progress;
  evidence.afterApply = {
    selectedMethod: after.selectedMethod,
    lastResultOk: after.lastResultOk,
    hasProcessed: after.hasProcessed,
    processedWidth: after.processedWidth,
    processedHeight: after.processedHeight,
    lastDurationMs: after.lastDurationMs,
    toastText: after.toastText,
    exportStatus: after.exportStatus,
    statusMode: after.statusMode,
    statusText: after.statusText,
    aiDeblurProgressText: after.aiDeblurProgressText,
    aiDeblurSizeText: after.aiDeblurSizeText,
    aiDeblurWarningVisible: after.aiDeblurWarningVisible,
    wallMs,
  };

  const toast = String(after.toastText || '');
  const rejected = after.statusMode === 'error' && toast.includes('NAFNET_QUALITY_REJECTED');
  if (rejected) {
    if (after.hasProcessed) {
      throw Object.assign(new Error('quality reject left a processed canvas'), { evidence, wall_ms: wallMs });
    }
    evidence.finished_at = new Date().toISOString();
    evidence.quality_gate = 'rejected';
    evidence.error_code = 'NAFNET_QUALITY_REJECTED';
    evidence.export_file = '';
    return {
      record: {
        record_id: recordId(src.source),
        method: UI_METHOD,
        source_image: src.source,
        reference_image: src.reference,
        degradation: src.degradation,
        status: 'rejected',
        quality_gate: 'rejected',
        error_code: 'NAFNET_QUALITY_REJECTED',
        input_width: 1024,
        input_height: 1024,
        output_width: null,
        output_height: null,
        output_format: '',
        baseline_psnr_db: psnrText(baseline),
        baseline_ssim: typeof baseline.ssim === 'number' ? baseline.ssim.toFixed(6) : baseline.ssim,
        psnr_db: null,
        ssim: null,
        delta_psnr_db: null,
        delta_ssim: null,
        ...metricFields('baseline_', baseline),
        rms_contrast: null,
        immerkaer_sigma: null,
        tenengrad: null,
        p5_p95_span: null,
        near_black_pct: null,
        near_white_pct: null,
        delta_rms_contrast: null,
        delta_immerkaer_sigma: null,
        delta_tenengrad: null,
        delta_p5_p95_span: null,
        wall_ms: wallMs,
        engine_duration_ms: after.lastDurationMs,
        init_stage_ms: progress.init_stage_ms,
        inference_stage_ms: progress.inference_stage_ms,
        cold_start: coldStart,
        export_file: '',
        error: 'NAFNET_QUALITY_REJECTED',
      },
      evidence,
    };
  }

  if (after.statusMode === 'error' || after.lastResultOk !== true || !after.hasProcessed) {
    throw Object.assign(new Error(after.toastText || after.statusText || 'AI Deblurring failed'), {
      evidence,
      wall_ms: wallMs,
      engine_duration_ms: after.lastDurationMs,
    });
  }
  if (after.selectedMethod !== UI_METHOD) {
    throw Object.assign(new Error(`after apply, selectedMethod=${after.selectedMethod}`), {
      evidence,
      wall_ms: wallMs,
    });
  }
  if (after.processedWidth !== 1024 || after.processedHeight !== 1024) {
    throw Object.assign(new Error(`processed size ${after.processedWidth}x${after.processedHeight}`), {
      evidence,
      wall_ms: wallMs,
      engine_duration_ms: after.lastDurationMs,
    });
  }

  await page.click('button.nav-btn[data-page="export"]');
  await page.selectOption('#export-format', 'image/png');
  await page.fill('#export-name', `${src.stem}__${UI_METHOD}`);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page.click('#download-btn'),
  ]);
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  await download.saveAs(restoredPath);
  if (!fs.existsSync(restoredPath) || fs.statSync(restoredPath).size < 100) {
    throw Object.assign(new Error('exported PNG missing or empty'), { evidence, wall_ms: wallMs });
  }

  const scored = scoreAgainstReference(src.referencePath, restoredPath);
  evidence.psnrSsim = scored;
  if (!scored.ok) {
    throw Object.assign(new Error(scored.error || 'PSNR/SSIM failed'), { evidence, wall_ms: wallMs });
  }
  if (scored.width !== 1024 || scored.height !== 1024) {
    throw Object.assign(new Error(`exported size ${scored.width}x${scored.height}`), {
      evidence,
      wall_ms: wallMs,
    });
  }

  const basePsnr = baseline.psnr_db_text === 'inf' ? null : parseNumber(baseline.psnr_db);
  const outPsnr = scored.psnr_db_text === 'inf' ? null : parseNumber(scored.psnr_db);
  evidence.finished_at = new Date().toISOString();
  evidence.scored_against = src.reference;
  evidence.not_scored_against = src.source === src.reference ? null : src.source;
  evidence.export_file = outName;
  evidence.ui_method_confirmed = true;
  evidence.quality_gate = 'accepted';

  return {
    record: {
      record_id: recordId(src.source),
      method: UI_METHOD,
      source_image: src.source,
      reference_image: src.reference,
      degradation: src.degradation,
      status: 'ok',
      quality_gate: 'accepted',
      error_code: '',
      input_width: 1024,
      input_height: 1024,
      output_width: scored.width,
      output_height: scored.height,
      output_format: 'PNG',
      baseline_psnr_db: psnrText(baseline),
      baseline_ssim: typeof baseline.ssim === 'number' ? baseline.ssim.toFixed(6) : baseline.ssim,
      psnr_db: psnrText(scored),
      ssim: typeof scored.ssim === 'number' ? scored.ssim.toFixed(6) : scored.ssim,
      delta_psnr_db: basePsnr == null || outPsnr == null ? null : outPsnr - basePsnr,
      delta_ssim: delta(scored.ssim, baseline.ssim),
      ...metricFields('baseline_', baseline),
      ...metricFields('', scored),
      delta_rms_contrast: delta(scored.rms_contrast, baseline.rms_contrast),
      delta_immerkaer_sigma: delta(scored.immerkaer_sigma, baseline.immerkaer_sigma),
      delta_tenengrad: delta(scored.tenengrad, baseline.tenengrad),
      delta_p5_p95_span: delta(scored.p5_p95_span, baseline.p5_p95_span),
      wall_ms: wallMs,
      engine_duration_ms: after.lastDurationMs,
      init_stage_ms: progress.init_stage_ms,
      inference_stage_ms: progress.inference_stage_ms,
      cold_start: coldStart,
      export_file: `restored/${outName}`,
      error: '',
    },
    evidence,
    restoredPath,
  };
}

function completed(record, src) {
  if (!record) return false;
  if (record.status === 'rejected' && record.error_code === 'NAFNET_QUALITY_REJECTED') return true;
  if (record.status !== 'ok' || !record.export_file) return false;
  return fs.existsSync(path.join(OUT_DIR, record.export_file));
}

function importPilotRecords(results, evidence) {
  const pilotDir = path.join(E6_ROOT, 'pilot');
  const pilotResults = loadJson(path.join(pilotDir, 'results.json'), []);
  const pilotEvidence = loadJson(path.join(pilotDir, 'evidence.json'), []);
  let copied = 0;
  if (!Array.isArray(pilotResults)) return { results, evidence, copied };
  for (const rec of pilotResults) {
    if (!rec || rec.degradation === 'pristine') continue;
    if (rec.status !== 'ok' && rec.status !== 'rejected') continue;
    if (rec.status === 'ok') {
      if (!rec.export_file) continue;
      const srcFile = path.join(pilotDir, rec.export_file);
      const destFile = path.join(OUT_DIR, rec.export_file);
      if (!fs.existsSync(srcFile)) continue;
      if (!fs.existsSync(destFile)) {
        fs.mkdirSync(path.dirname(destFile), { recursive: true });
        fs.copyFileSync(srcFile, destFile);
      }
    }
    const shotRel = `ui_evidence/${path.basename(rec.source_image, '.png')}__ui.png`;
    const shotSrc = path.join(pilotDir, shotRel);
    const shotDest = path.join(OUT_DIR, shotRel);
    if (fs.existsSync(shotSrc) && !fs.existsSync(shotDest)) {
      fs.mkdirSync(path.dirname(shotDest), { recursive: true });
      fs.copyFileSync(shotSrc, shotDest);
    }
    const already = results.find((r) => r.record_id === rec.record_id && (r.status === 'ok' || r.status === 'rejected'));
    if (!already) {
      results.push({ ...rec, imported_from_pilot: true });
      copied += 1;
    }
  }
  if (Array.isArray(pilotEvidence)) {
    for (const ev of pilotEvidence) {
      if (ev.degradation === 'pristine') continue;
      const exists = evidence.some((e) => e.record_id && ev.record_id && e.record_id === ev.record_id);
      if (!exists) evidence.push({ ...ev, imported_from_pilot: true });
    }
  }
  return { results, evidence, copied };
}

function assertPilotReady() {
  const pilotDir = path.join(E6_ROOT, 'pilot');
  const pilotResults = loadJson(path.join(pilotDir, 'results.json'), []);
  if (!Array.isArray(pilotResults) || pilotResults.length !== 4) {
    throw new Error('full run requires a completed 4-record pilot');
  }
  const bad = pilotResults.filter((r) => r.status !== 'ok' && r.status !== 'rejected');
  if (bad.length) throw new Error(`pilot has incomplete records: ${bad.map((r) => r.record_id).join(', ')}`);
  const auditPath = path.join(pilotDir, 'AUDIT.md');
  if (!fs.existsSync(auditPath) || !fs.readFileSync(auditPath, 'utf8').includes('**Verdict:** PASS')) {
    throw new Error('pilot audit is missing or not PASS');
  }
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const sources = buildSources(manifest);
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  fs.mkdirSync(UI_DIR, { recursive: true });
  if (!fs.existsSync(INTEGRITY_JSON)) writeJson(INTEGRITY_JSON, snapshotIntegrity());

  let results = loadJson(RESULTS_JSON, []);
  if (!Array.isArray(results)) results = [];
  let evidence = loadJson(EVIDENCE_JSON, []);
  if (!Array.isArray(evidence)) evidence = [];

  if (!PILOT) {
    assertPilotReady();
    const imported = importPilotRecords(results, evidence);
    results = imported.results;
    evidence = imported.evidence;
    if (imported.copied) {
      persist(results, evidence);
      console.log(`Imported ${imported.copied} pilot record(s) without rerunning them`);
    }
  }

  console.log(`E6 ${PILOT ? 'pilot' : 'full'}: ${sources.length} image(s)`);
  sources.forEach((s, i) => console.log(`  ${i + 1}. ${s.source} → ${s.reference} [${s.degradation}]`));

  const pending = sources.filter((src) => {
    const existing = results.find((r) => r.record_id === recordId(src.source));
    return !completed(existing, src);
  });

  if (pending.length) {
    const { server, baseUrl } = await startDevServer();
    console.log('dev server', baseUrl);
    const playwright = await ensurePlaywright();
    const browser = await playwright.chromium.launch({ headless: true });
    const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 1000 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    let coldStart = true;

    try {
      await ensureFrontend(page, baseUrl);
      for (const src of sources) {
        const key = recordId(src.source);
        const existing = results.find((r) => r.record_id === key);
        if (completed(existing, src)) {
          console.log(`[RESUME] skip ${key}`);
          continue;
        }
        console.log(`[NAFNET] ${key} cold_start=${coldStart}`);
        try {
          const baseline = baselineFor(src);
          await uploadSource(page, src);
          const { record, evidence: ev } = await runDeblur(page, src, coldStart, baseline);
          ev.pageErrors = pageErrors.slice();
          results = results.filter((r) => r.record_id !== key);
          results.push(record);
          evidence = evidence.filter((e) => e.record_id !== key);
          evidence.push(ev);
          persist(results, evidence);
          if (record.status === 'rejected') {
            console.log(`[REJECTED] ${key} wall=${record.wall_ms}ms code=${record.error_code}`);
          } else {
            console.log(
              `[OK] ${key} PSNR=${record.psnr_db} SSIM=${record.ssim} dPSNR=${record.delta_psnr_db} wall=${record.wall_ms}ms`
            );
          }
          coldStart = false;
        } catch (err) {
          const extra = err && err.evidence ? err.evidence : {};
          results = results.filter((r) => r.record_id !== key);
          results.push({
            record_id: key,
            method: UI_METHOD,
            source_image: src.source,
            reference_image: src.reference,
            degradation: src.degradation,
            wall_ms: extra.wall_ms == null ? (err && err.wall_ms) || null : extra.wall_ms,
            engine_duration_ms: extra.engine_duration_ms == null ? null : extra.engine_duration_ms,
            cold_start: coldStart,
            status: 'failed',
            quality_gate: '',
            error_code: '',
            error: err && err.message ? err.message : String(err),
          });
          evidence = evidence.filter((e) => e.record_id !== key);
          evidence.push({
            record_id: key,
            source_image: src.source,
            reference_image: src.reference,
            degradation: src.degradation,
            method: UI_METHOD,
            error: err && err.message ? err.message : String(err),
            pageErrors: pageErrors.slice(),
            ...extra,
          });
          persist(results, evidence);
          console.error(`[FAIL] ${key} — ${err && err.message ? err.message : err}`);
          coldStart = true;
          await ensureFrontend(page, baseUrl);
        }
        pageErrors.length = 0;
      }
    } finally {
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    }
  } else {
    console.log('All records already complete; skipping browser run');
  }

  const summary = writeSummary(results);
  const ok = results.filter((r) => r.status === 'ok').length;
  const rejected = results.filter((r) => r.status === 'rejected').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log('');
  console.log(`E6 ${PILOT ? 'pilot' : 'full'} summary`);
  console.log(`accepted ${ok}; rejected ${rejected}; failed ${failed}; sources ${sources.length}`);
  for (const row of summary) {
    console.log(`  ${row.group}: accepted ${row.n_accepted}/${row.n}; PSNR n=${row.psnr_n}`);
  }
  console.log(`Results: ${RESULTS_CSV}`);

  const analysisArgs = [path.join(__dirname, 'analyze_e6.py')];
  if (PILOT) analysisArgs.push('--pilot');
  const analysis = spawnSync(pythonCmd(), ['-u', ...analysisArgs], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: 'inherit',
  });
  if (analysis.status) process.exitCode = 1;
  if (failed > 0 || ok + rejected !== sources.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
