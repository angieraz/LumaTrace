/**
 * LumaTrace Chapter 4 — E5 AI Upscale ×4 vs Bicubic ×4.
 *
 * AI Upscale is driven through the production UI (#apply-method). Bicubic ×4
 * uses the research toolkit (Pillow BICUBIC), not the production engine.
 * PSNR/SSIM are vs the pristine 1024×1024 crop only.
 *
 *   node research/experiments/run-e5.mjs --pilot
 *   node research/experiments/run-e5.mjs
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
const E5_ROOT = path.join(__dirname, 'E5');
const OUT_DIR = PILOT ? path.join(E5_ROOT, 'pilot') : E5_ROOT;
const RESTORED_DIR = path.join(OUT_DIR, 'restored');
const BICUBIC_DIR = path.join(OUT_DIR, 'bicubic');
const RESULTS_JSON = path.join(OUT_DIR, 'results.json');
const RESULTS_CSV = path.join(OUT_DIR, 'results.csv');
const EVIDENCE_JSON = path.join(OUT_DIR, 'evidence.json');
const SUMMARY_JSON = path.join(OUT_DIR, 'summary.json');
const SUMMARY_CSV = path.join(OUT_DIR, 'summary.csv');
const INTEGRITY_JSON = path.join(OUT_DIR, 'integrity_snapshot.json');
const BICUBIC_ONE = path.join(__dirname, 'bicubic_one.py');
const E1_DIR = path.join(__dirname, 'E1');
const E2_DIR = path.join(__dirname, 'E2');
const E3_DIR = path.join(__dirname, 'E3');
const E4_DIR = path.join(__dirname, 'E4');

const APPLY_TIMEOUT_MS = 600000;
const PILOT_SOURCE = 'Aerial_view_of_a_forest_road_(Unsplash)__lr4.png';
const UI_METHOD = 'ai-upscale-x4';

const RESULT_FIELDS = [
  'record_id',
  'method',
  'source_image',
  'reference_image',
  'input_width',
  'input_height',
  'output_width',
  'output_height',
  'psnr_db',
  'ssim',
  'wall_ms',
  'engine_duration_ms',
  'init_stage_ms',
  'inference_stage_ms',
  'cold_start',
  'export_file',
  'status',
  'error',
];

function sha256File(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function recordId(source, method) {
  return `${path.basename(source, '.png')}::${method}`;
}

function fmtNum(value, digits) {
  if (value == null || !Number.isFinite(Number(value))) return '';
  return Number(value).toFixed(digits);
}

function rowFromRecord(record) {
  return {
    record_id: record.record_id || '',
    method: record.method || '',
    source_image: record.source_image || '',
    reference_image: record.reference_image || '',
    input_width: record.input_width == null ? '' : record.input_width,
    input_height: record.input_height == null ? '' : record.input_height,
    output_width: record.output_width == null ? '' : record.output_width,
    output_height: record.output_height == null ? '' : record.output_height,
    psnr_db: record.psnr_db == null ? '' : record.psnr_db,
    ssim: record.ssim == null ? '' : record.ssim,
    wall_ms: record.wall_ms == null ? '' : record.wall_ms,
    engine_duration_ms: record.engine_duration_ms == null ? '' : record.engine_duration_ms,
    init_stage_ms: record.init_stage_ms == null ? '' : record.init_stage_ms,
    inference_stage_ms: record.inference_stage_ms == null ? '' : record.inference_stage_ms,
    cold_start: record.cold_start == null ? '' : String(record.cold_start),
    export_file: record.export_file || '',
    status: record.status || '',
    error: record.error || '',
  };
}

function classifyProgress(log, doneAt) {
  const events = Array.isArray(log) ? log : [];
  const stamp = (pred) => {
    const hit = events.find((e) => pred(String(e.text || '')));
    return hit && Number.isFinite(hit.t) ? hit.t : null;
  };
  const t0 = events.length && Number.isFinite(events[0].t) ? events[0].t : null;
  const tInit = stamp((text) => text.includes('ініціалізац'));
  const tInfer = stamp((text) => text.includes('фрагмент') || text.includes('обробка фрагмент'));
  const tDone = stamp((text) => text.includes('готово'));
  const end = tDone != null ? tDone : Number.isFinite(doneAt) ? doneAt : null;
  const initStart = tInit != null ? tInit : t0;
  let initMs = null;
  let inferMs = null;
  if (initStart != null && tInfer != null && tInfer >= initStart) initMs = tInfer - initStart;
  else if (initStart != null && end != null && tInfer == null && end >= initStart) initMs = end - initStart;
  if (tInfer != null && end != null && end >= tInfer) inferMs = end - tInfer;
  return {
    init_stage_ms: initMs == null ? null : Math.round(initMs),
    inference_stage_ms: inferMs == null ? null : Math.round(inferMs),
    saw_initialize: tInit != null,
    saw_inference: tInfer != null,
    saw_complete: tDone != null || Number.isFinite(doneAt),
    inference_end: tDone != null ? 'progress-complete' : Number.isFinite(doneAt) ? 'processing-done' : null,
    progress_log: events,
  };
}

function persist(results, evidence) {
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  fs.mkdirSync(BICUBIC_DIR, { recursive: true });
  writeJson(RESULTS_JSON, results);
  writeCsv(RESULTS_CSV, RESULT_FIELDS, results.map(rowFromRecord));
  writeJson(EVIDENCE_JSON, evidence);
  writeSummary(results);
}

function writeSummary(results) {
  const rows = [];
  for (const method of ['ai-upscale-x4', 'bicubic-x4']) {
    const chunk = results.filter((r) => r.method === method && r.status === 'ok');
    const failed = results.filter((r) => r.method === method && r.status !== 'ok').length;
    const psnr = sampleMeanStd(chunk.map((r) => parseNumber(r.psnr_db)));
    const ssim = sampleMeanStd(chunk.map((r) => parseNumber(r.ssim)));
    const wall = sampleMeanStd(chunk.map((r) => parseNumber(r.wall_ms)));
    rows.push({
      method,
      n_ok: chunk.length,
      n_failed: failed,
      psnr_report: psnr.n === 1 ? `${psnr.mean.toFixed(4)} (n=1; sample std undefined)` : psnr.report,
      psnr_mean: psnr.mean,
      psnr_std: psnr.n > 1 ? psnr.std : '',
      psnr_n: psnr.n,
      ssim_report: ssim.n === 1 ? `${ssim.mean.toFixed(4)} (n=1; sample std undefined)` : ssim.report,
      ssim_mean: ssim.mean,
      ssim_std: ssim.n > 1 ? ssim.std : '',
      ssim_n: ssim.n,
      wall_ms_report: wall.n === 1 ? `${wall.mean.toFixed(1)} (n=1; sample std undefined)` : wall.report,
      wall_ms_mean: wall.mean,
      wall_ms_std: wall.n > 1 ? wall.std : '',
      wall_ms_n: wall.n,
    });
  }
  writeJson(SUMMARY_JSON, rows);
  writeCsv(
    SUMMARY_CSV,
    [
      'method',
      'n_ok',
      'n_failed',
      'psnr_report',
      'psnr_mean',
      'psnr_std',
      'psnr_n',
      'ssim_report',
      'ssim_mean',
      'ssim_std',
      'ssim_n',
      'wall_ms_report',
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
    path.join(E1_DIR, 'results.json'),
    path.join(E2_DIR, 'results.json'),
    path.join(E3_DIR, 'results.json'),
    path.join(E4_DIR, 'results.json'),
    MANIFEST_PATH,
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

function buildSources(manifest) {
  const rows = (manifest.degradations || []).filter((row) => row.tag === 'lr4');
  rows.sort((a, b) => String(a.output_filename).localeCompare(String(b.output_filename), 'en'));
  const selected = PILOT ? rows.filter((row) => row.output_filename === PILOT_SOURCE) : rows;
  if (PILOT && selected.length !== 1) throw new Error(`pilot source missing: ${PILOT_SOURCE}`);
  return selected.map((row) => {
    const source = row.output_filename;
    const reference = row.reference_filename;
    const sourcePath = path.join(DATA_DIR, source);
    const referencePath = path.join(DATA_DIR, reference);
    if (!fs.existsSync(sourcePath)) throw new Error(`missing source ${sourcePath}`);
    if (!fs.existsSync(referencePath)) throw new Error(`missing reference ${referencePath}`);
    if (source === reference) throw new Error(`source equals reference for ${source}`);
    return { source, stem: path.basename(source, '.png'), reference, sourcePath, referencePath };
  });
}

function runBicubic(src) {
  const outName = `${src.stem}__bicubic.png`;
  const outPath = path.join(BICUBIC_DIR, outName);
  const proc = spawnSync(
    pythonCmd(),
    [BICUBIC_ONE, '--src', src.sourcePath, '--out', outPath, '--scale', '4'],
    { encoding: 'utf8', cwd: ROOT }
  );
  const stdout = (proc.stdout || '').trim();
  if (!stdout) {
    return { ok: false, error: (proc.stderr || '').trim() || `bicubic_one.py exited ${proc.status}` };
  }
  try {
    const parsed = JSON.parse(stdout.split('\n').filter(Boolean).pop());
    parsed.path = outPath;
    parsed.export_file = outName;
    return parsed;
  } catch (err) {
    return { ok: false, error: `bicubic parse failed: ${err.message}` };
  }
}

function scoreFile(referencePath, filePath) {
  return scoreAgainstReference(referencePath, filePath);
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
      return s.hasOriginal && s.imageName === name && s.width > 0;
    },
    src.stem,
    { timeout: 30000 }
  );
  const uploaded = await getState(page);
  if (uploaded.width !== 256 || uploaded.height !== 256) {
    throw new Error(`unexpected upload size ${uploaded.width}x${uploaded.height}`);
  }
  return uploaded;
}

async function runAi(page, src, coldStart) {
  const outName = `${src.stem}__ai-upscale-x4.png`;
  const restoredPath = path.join(RESTORED_DIR, outName);
  const evidence = {
    source_image: src.source,
    reference_image: src.reference,
    method: UI_METHOD,
    cold_start: coldStart,
    started_at: new Date().toISOString(),
  };

  await page.click('button.nav-btn[data-page="methods"]');
  await page.click(`.method[data-method="${UI_METHOD}"]`);
  const before = await page.evaluate(() => {
    const selected = document.querySelector('.method.selected');
    const state = window.LumaTraceApp.getState();
    const planned = window.LumaTrace.planUiEnhancementSteps('ai-upscale-x4', {}, {});
    return {
      selectedMethodAttr: selected ? selected.getAttribute('data-method') : null,
      selectedMethod: state.selectedMethod,
      aiUpscaleControlsVisible: state.aiUpscaleControlsVisible,
      basicControlsVisible: state.basicControlsVisible,
      aiSizeText: state.aiSizeText,
      aiWarningVisible: state.aiWarningVisible,
      registeredMethods: state.registeredMethods,
      planned,
    };
  });
  evidence.beforeApply = before;
  if (before.selectedMethodAttr !== UI_METHOD || before.selectedMethod !== UI_METHOD) {
    throw Object.assign(new Error(`UI did not select ${UI_METHOD}`), { evidence });
  }
  if (!before.aiUpscaleControlsVisible || before.basicControlsVisible) {
    throw Object.assign(new Error('AI Upscale controls not visible'), { evidence });
  }
  const planned = before.planned && before.planned[0];
  if (!planned || planned.methodId !== UI_METHOD) {
    throw Object.assign(new Error(`planner did not map to ${UI_METHOD}`), { evidence });
  }
  if (!Array.isArray(before.registeredMethods) || !before.registeredMethods.includes(UI_METHOD)) {
    throw Object.assign(new Error('ai-upscale-x4 is not registered'), { evidence });
  }

  await page.evaluate(() => {
    window.__e5Progress = [];
    window.__e5DoneAt = null;
  });
  const genBefore = (await getState(page)).processGeneration;
  const t0 = Date.now();
  await page.click('#apply-method');
  try {
    await page.waitForFunction(
      (prevGen) => {
        const el = document.getElementById('ai-upscale-progress-text');
        const text = el ? el.textContent : '';
        const log = window.__e5Progress || (window.__e5Progress = []);
        if (!log.length || log[log.length - 1].text !== text) {
          log.push({ t: performance.now(), text });
        }
        const s = window.LumaTraceApp.getState();
        if (s.processGeneration <= prevGen) return false;
        if (s.processing) return false;
        if (s.lastResultOk === true && s.hasProcessed) {
          if (window.__e5DoneAt == null) window.__e5DoneAt = performance.now();
          return true;
        }
        if (s.statusMode === 'error') return true;
        return false;
      },
      genBefore,
      { timeout: APPLY_TIMEOUT_MS, polling: 200 }
    );
  } catch (err) {
    evidence.afterApply = await getState(page).catch(() => null);
    evidence.progress = await page.evaluate(() => window.__e5Progress || []).catch(() => []);
    throw Object.assign(new Error(`apply timed out: ${err.message}`), { evidence });
  }
  const wallMs = Date.now() - t0;
  const after = await getState(page);
  const progressBundle = await page.evaluate(() => ({
    log: window.__e5Progress || [],
    doneAt: window.__e5DoneAt,
  }));
  const progress = classifyProgress(progressBundle.log, progressBundle.doneAt);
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
    aiProgressText: after.aiProgressText,
    qualityLooksLikeX4: after.qualityLooksLikeX4,
    qualityResolutionChanged: after.qualityResolutionChanged,
    qualitySharpnessComparable: after.qualitySharpnessComparable,
    qualityNoiseComparable: after.qualityNoiseComparable,
    wallMs,
  };

  if (after.statusMode === 'error' || after.lastResultOk !== true || !after.hasProcessed) {
    throw Object.assign(new Error(after.toastText || after.statusText || 'AI Upscale failed'), {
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
    throw Object.assign(
      new Error(`processed size ${after.processedWidth}x${after.processedHeight}`),
      { evidence, wall_ms: wallMs, engine_duration_ms: after.lastDurationMs }
    );
  }

  await page.click('button.nav-btn[data-page="export"]');
  await page.selectOption('#export-format', 'image/png');
  await page.fill('#export-name', `${src.stem}__ai-upscale-x4`);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page.click('#download-btn'),
  ]);
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  await download.saveAs(restoredPath);
  if (!fs.existsSync(restoredPath) || fs.statSync(restoredPath).size < 100) {
    throw Object.assign(new Error('exported PNG missing or empty'), { evidence, wall_ms: wallMs });
  }

  const scored = scoreFile(src.referencePath, restoredPath);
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

  evidence.finished_at = new Date().toISOString();
  evidence.scored_against = src.reference;
  evidence.not_scored_against = src.source;
  evidence.export_file = outName;
  evidence.ui_method_confirmed = true;

  return {
    record: {
      record_id: recordId(src.source, UI_METHOD),
      method: UI_METHOD,
      source_image: src.source,
      reference_image: src.reference,
      input_width: 256,
      input_height: 256,
      output_width: scored.width,
      output_height: scored.height,
      psnr_db: scored.psnr_db_text || scored.psnr_db,
      ssim: typeof scored.ssim === 'number' ? scored.ssim.toFixed(6) : scored.ssim,
      wall_ms: wallMs,
      engine_duration_ms: after.lastDurationMs,
      init_stage_ms: progress.init_stage_ms,
      inference_stage_ms: progress.inference_stage_ms,
      cold_start: coldStart,
      export_file: `restored/${outName}`,
      status: 'ok',
      error: '',
    },
    evidence,
    restoredPath,
  };
}

function bicubicRecord(src, bicubic, scored) {
  return {
    record_id: recordId(src.source, 'bicubic-x4'),
    method: 'bicubic-x4',
    source_image: src.source,
    reference_image: src.reference,
    input_width: 256,
    input_height: 256,
    output_width: scored.width,
    output_height: scored.height,
    psnr_db: scored.psnr_db_text || scored.psnr_db,
    ssim: typeof scored.ssim === 'number' ? scored.ssim.toFixed(6) : scored.ssim,
    wall_ms: null,
    engine_duration_ms: null,
    init_stage_ms: null,
    inference_stage_ms: null,
    cold_start: null,
    export_file: `bicubic/${bicubic.export_file}`,
    status: 'ok',
    error: '',
    skipped_existing: !!bicubic.skipped,
    kernel: 'Pillow BICUBIC',
  };
}

function importPilotRecords(results, evidence) {
  const pilotDir = path.join(E5_ROOT, 'pilot');
  const pilotResults = loadJson(path.join(pilotDir, 'results.json'), []);
  const pilotEvidence = loadJson(path.join(pilotDir, 'evidence.json'), []);
  let copied = 0;
  if (!Array.isArray(pilotResults)) return { results, evidence, copied };
  for (const rec of pilotResults) {
    if (!rec || rec.status !== 'ok' || !rec.export_file) continue;
    const srcFile = path.join(pilotDir, rec.export_file);
    const destFile = path.join(OUT_DIR, rec.export_file);
    if (!fs.existsSync(srcFile)) continue;
    if (!fs.existsSync(destFile)) {
      fs.mkdirSync(path.dirname(destFile), { recursive: true });
      fs.copyFileSync(srcFile, destFile);
    }
    const already = results.find((r) => r.record_id === rec.record_id && r.status === 'ok');
    if (!already) {
      results.push({ ...rec, imported_from_pilot: true });
      copied += 1;
    }
  }
  if (Array.isArray(pilotEvidence)) {
    for (const ev of pilotEvidence) {
      const exists = evidence.some((e) => {
        if (ev.record_id && e.record_id) return e.record_id === ev.record_id;
        return e.source_image === ev.source_image && e.method === ev.method;
      });
      if (!exists) evidence.push({ ...ev, imported_from_pilot: true });
    }
  }
  return { results, evidence, copied };
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const sources = buildSources(manifest);
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  fs.mkdirSync(BICUBIC_DIR, { recursive: true });
  if (!fs.existsSync(INTEGRITY_JSON)) writeJson(INTEGRITY_JSON, snapshotIntegrity());

  let results = loadJson(RESULTS_JSON, []);
  if (!Array.isArray(results)) results = [];
  let evidence = loadJson(EVIDENCE_JSON, []);
  if (!Array.isArray(evidence)) evidence = [];
  if (!PILOT) {
    const imported = importPilotRecords(results, evidence);
    results = imported.results;
    evidence = imported.evidence;
    if (imported.copied) {
      persist(results, evidence);
      console.log(`Imported ${imported.copied} pilot record(s) without rerunning them`);
    }
  }

  console.log(`E5 ${PILOT ? 'pilot' : 'full'}: ${sources.length} lr4 image(s)`);
  sources.forEach((s, i) => console.log(`  ${i + 1}. ${s.source} → ${s.reference}`));

  for (const src of sources) {
    const key = recordId(src.source, 'bicubic-x4');
    const existing = results.find((r) => r.record_id === key && r.status === 'ok');
    const outPath = path.join(BICUBIC_DIR, `${src.stem}__bicubic.png`);
    if (existing && fs.existsSync(outPath)) {
      console.log(`[RESUME] skip ${key}`);
      continue;
    }
    console.log(`[BICUBIC] ${src.source}`);
    const bicubic = runBicubic(src);
    if (!bicubic.ok) {
      results = results.filter((r) => r.record_id !== key);
      results.push({
        record_id: key,
        method: 'bicubic-x4',
        source_image: src.source,
        reference_image: src.reference,
        status: 'failed',
        error: bicubic.error || 'bicubic failed',
      });
      persist(results, evidence);
      throw new Error(bicubic.error || 'bicubic failed');
    }
    const scored = scoreFile(src.referencePath, bicubic.path);
    if (!scored.ok || scored.width !== 1024 || scored.height !== 1024) {
      throw new Error(scored.error || `bicubic size ${scored.width}x${scored.height}`);
    }
    results = results.filter((r) => r.record_id !== key);
    results.push(bicubicRecord(src, bicubic, scored));
    evidence = evidence.filter((e) => e.record_id !== key);
    evidence.push({
      record_id: key,
      method: 'bicubic-x4',
      source_image: src.source,
      reference_image: src.reference,
      kernel: 'Pillow BICUBIC',
      scale: 4,
      skipped_existing: !!bicubic.skipped,
      scored_against: src.reference,
      not_scored_against: src.source,
      psnrSsim: scored,
    });
    persist(results, evidence);
    console.log(`[OK] ${key} PSNR=${scored.psnr_db_text} SSIM=${Number(scored.ssim).toFixed(6)}`);
  }

  const { server, baseUrl } = await startDevServer();
  console.log('dev server', baseUrl);
  const playwright = await ensurePlaywright();
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  let coldStart = true;

  try {
    await ensureFrontend(page, baseUrl);
    for (const src of sources) {
      const key = recordId(src.source, UI_METHOD);
      const outPath = path.join(RESTORED_DIR, `${src.stem}__ai-upscale-x4.png`);
      const existing = results.find((r) => r.record_id === key && r.status === 'ok');
      if (existing && fs.existsSync(outPath)) {
        console.log(`[RESUME] skip ${key}`);
        continue;
      }
      console.log(`[AI] ${key} cold_start=${coldStart}`);
      try {
        await uploadSource(page, src);
        const { record, evidence: ev } = await runAi(page, src, coldStart);
        const bicubicPath = path.join(BICUBIC_DIR, `${src.stem}__bicubic.png`);
        const versus = scoreFile(bicubicPath, path.join(RESTORED_DIR, `${src.stem}__ai-upscale-x4.png`));
        ev.versus_bicubic = versus;
        ev.pageErrors = pageErrors.slice();
        if (versus.ok && (versus.psnr_db_text === 'inf' || versus.mse === 0)) {
          throw Object.assign(new Error('AI export is identical to the Bicubic PNG'), { evidence: ev });
        }
        results = results.filter((r) => r.record_id !== key);
        results.push(record);
        evidence = evidence.filter((e) => !(e.source_image === src.source && e.method === UI_METHOD));
        evidence.push(ev);
        persist(results, evidence);
        console.log(
          `[OK] ${key} PSNR=${record.psnr_db} SSIM=${record.ssim} wall=${record.wall_ms}ms init=${record.init_stage_ms} infer=${record.inference_stage_ms}`
        );
        coldStart = false;
      } catch (err) {
        const extra = err && err.evidence ? err.evidence : {};
        results = results.filter((r) => r.record_id !== key);
        results.push({
          record_id: key,
          method: UI_METHOD,
          source_image: src.source,
          reference_image: src.reference,
          wall_ms: extra.wall_ms == null ? null : extra.wall_ms,
          engine_duration_ms: extra.engine_duration_ms == null ? null : extra.engine_duration_ms,
          cold_start: coldStart,
          status: 'failed',
          error: err && err.message ? err.message : String(err),
        });
        evidence = evidence.filter((e) => !(e.source_image === src.source && e.method === UI_METHOD));
        evidence.push({
          source_image: src.source,
          reference_image: src.reference,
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

  const summary = writeSummary(results);
  const okAi = results.filter((r) => r.method === UI_METHOD && r.status === 'ok').length;
  const failAi = results.filter((r) => r.method === UI_METHOD && r.status !== 'ok').length;
  console.log('');
  console.log(`E5 ${PILOT ? 'pilot' : 'full'} summary`);
  console.log(`AI ok ${okAi} / ${sources.length}; failed ${failAi}`);
  for (const row of summary) console.log(`  ${row.method}: PSNR ${row.psnr_report}; SSIM ${row.ssim_report}`);
  console.log(`Results: ${RESULTS_CSV}`);

  if (!PILOT) {
    const analysis = spawnSync(pythonCmd(), [path.join(__dirname, 'analyze_e5.py')], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'inherit',
    });
    if (analysis.status) process.exitCode = 1;
  } else {
    const analysis = spawnSync(
      pythonCmd(),
      [path.join(__dirname, 'analyze_e5.py'), '--pilot'],
      { cwd: ROOT, encoding: 'utf8', stdio: 'inherit' }
    );
    if (analysis.status) process.exitCode = 1;
  }

  if (failAi > 0 || okAi !== sources.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
