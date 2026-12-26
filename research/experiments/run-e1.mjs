/**
 * LumaTrace Chapter 4 — E1 dark-image correction (Stage 2).
 *
 * Drives the real production UI. Brightness / Contrast / Saturation / Balanced / Auto
 * all go through clicks and sliders. PSNR/SSIM vs the pristine reference only.
 *
 * Does not call engine.runMethod from Node. Does not modify production code.
 *
 *   node research/experiments/run-e1.mjs --pilot
 *   node research/experiments/run-e1.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DATA_DIR,
  MANIFEST_PATH,
  emptyMetrics,
  ensurePlaywright,
  loadJson,
  metricsFromQm,
  parseNumber,
  sampleMeanStd,
  scoreAgainstReference,
  startDevServer,
  writeCsv,
  writeJson,
} from './browser_harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, 'E1');
const RESTORED_DIR = path.join(OUT_DIR, 'restored');
const RESULTS_JSON = path.join(OUT_DIR, 'results.json');
const RESULTS_CSV = path.join(OUT_DIR, 'results.csv');
const EVIDENCE_JSON = path.join(OUT_DIR, 'evidence.json');
const SUMMARY_JSON = path.join(OUT_DIR, 'summary.json');
const SUMMARY_CSV = path.join(OUT_DIR, 'summary.csv');
const AUTO_JSON = path.join(OUT_DIR, 'auto_vs_best.json');

const APPLY_TIMEOUT_MS = 60000;
const METRICS_TIMEOUT_MS = 30000;
const PILOT_LIMIT = 3;

/**
 * UI ranges (frontend/index.html):
 *   #brightness -60..60, #contrast -50..80, #saturation -80..100, #sharpness 0..100
 *
 * resolveEnhancementParams (core/enhance.js) only substitutes defaults when a
 * slider is 0. Brightness +30 / Contrast +40 / Saturation +30 must therefore be
 * set on the sliders. Balanced with all zeros becomes {8, 12, 8, 0}. Auto uses
 * analysis.recommendMethod then those same defaults.
 */
const CONFIGS = [
  {
    id: 'brightness30',
    uiMethod: 'brightness',
    sliders: { brightness: 30, contrast: 0, saturation: 0, sharpness: 0 },
    expectedResolved: { brightness: 30, contrast: 0, saturation: 0, sharpness: 0 },
  },
  {
    id: 'contrast40',
    uiMethod: 'contrast',
    sliders: { brightness: 0, contrast: 40, saturation: 0, sharpness: 0 },
    expectedResolved: { brightness: 0, contrast: 40, saturation: 0, sharpness: 0 },
  },
  {
    id: 'saturation30',
    uiMethod: 'saturation',
    sliders: { brightness: 0, contrast: 0, saturation: 30, sharpness: 0 },
    expectedResolved: { brightness: 0, contrast: 0, saturation: 30, sharpness: 0 },
  },
  {
    id: 'balanced',
    uiMethod: 'balanced',
    sliders: { brightness: 0, contrast: 0, saturation: 0, sharpness: 0 },
    expectedResolved: { brightness: 8, contrast: 12, saturation: 8, sharpness: 0 },
  },
  {
    id: 'auto',
    uiMethod: 'auto',
    sliders: { brightness: 0, contrast: 0, saturation: 0, sharpness: 0 },
    expectedResolved: null,
  },
];

const CSV_FIELDS = [
  'source_image',
  'reference_image',
  'degradation',
  'config_id',
  'ui_method',
  'auto_recommended_method',
  'resolved_brightness',
  'resolved_contrast',
  'resolved_saturation',
  'resolved_sharpness',
  'original_sharpness',
  'original_noise',
  'original_contrast',
  'original_dynamic_range',
  'original_clipping',
  'original_resolution',
  'processed_sharpness',
  'processed_noise',
  'processed_contrast',
  'processed_dynamic_range',
  'processed_clipping',
  'processed_resolution',
  'psnr_db',
  'ssim',
  'processing_time_ms',
  'engine_duration_ms',
  'status',
  'error',
];

function isPilot() {
  return process.argv.includes('--pilot');
}

function recordKey(source, configId) {
  return `${source}::${configId}`;
}

function exportStem(source, configId) {
  return `${path.basename(source, '.png')}__cfg-${configId}`;
}

function rowFromRecord(record) {
  const orig = record.original_metrics || emptyMetrics();
  const proc = record.processed_metrics || emptyMetrics();
  const resolved = record.resolved_params || {};
  return {
    source_image: record.source_image || '',
    reference_image: record.reference_image || '',
    degradation: record.degradation || '',
    config_id: record.config_id || '',
    ui_method: record.ui_method || '',
    auto_recommended_method: record.auto_recommended_method || '',
    resolved_brightness: resolved.brightness == null ? '' : resolved.brightness,
    resolved_contrast: resolved.contrast == null ? '' : resolved.contrast,
    resolved_saturation: resolved.saturation == null ? '' : resolved.saturation,
    resolved_sharpness: resolved.sharpness == null ? '' : resolved.sharpness,
    original_sharpness: orig.sharpness || '',
    original_noise: orig.noise || '',
    original_contrast: orig.contrast || '',
    original_dynamic_range: orig.dynamicRange || '',
    original_clipping: orig.clipping || '',
    original_resolution: orig.resolution || '',
    processed_sharpness: proc.sharpness || '',
    processed_noise: proc.noise || '',
    processed_contrast: proc.contrast || '',
    processed_dynamic_range: proc.dynamicRange || '',
    processed_clipping: proc.clipping || '',
    processed_resolution: proc.resolution || '',
    psnr_db: record.psnr_db == null ? '' : record.psnr_db,
    ssim: record.ssim == null ? '' : record.ssim,
    processing_time_ms: record.processing_time_ms == null ? '' : record.processing_time_ms,
    engine_duration_ms: record.engine_duration_ms == null ? '' : record.engine_duration_ms,
    status: record.status || '',
    error: record.error || '',
  };
}

function persist(results, evidence, autoEval) {
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  writeJson(RESULTS_JSON, results);
  writeCsv(RESULTS_CSV, CSV_FIELDS, results.map(rowFromRecord));
  writeJson(EVIDENCE_JSON, evidence);
  writeJson(AUTO_JSON, autoEval);
  writeSummary(results);
}

function writeSummary(results) {
  const ok = results.filter((r) => r.status === 'ok');
  const groups = {};
  for (const cfg of CONFIGS) groups[cfg.id] = [];
  for (const r of ok) {
    if (!groups[r.config_id]) groups[r.config_id] = [];
    groups[r.config_id].push(r);
  }
  const summary = [];
  for (const cfg of CONFIGS) {
    const chunk = groups[cfg.id] || [];
    const psnr = sampleMeanStd(chunk.map((r) => parseNumber(r.psnr_db)).filter((v) => v != null));
    const ssim = sampleMeanStd(chunk.map((r) => parseNumber(r.ssim)).filter((v) => v != null));
    summary.push({
      config_id: cfg.id,
      ui_method: cfg.uiMethod,
      n_ok: chunk.length,
      n_failed: results.filter((r) => r.config_id === cfg.id && r.status === 'failed').length,
      psnr_report: psnr.report,
      psnr_mean: psnr.mean,
      psnr_std: psnr.std,
      psnr_n: psnr.n,
      ssim_report: ssim.report,
      ssim_mean: ssim.mean,
      ssim_std: ssim.std,
      ssim_n: ssim.n,
    });
  }
  writeJson(SUMMARY_JSON, summary);
  writeCsv(
    SUMMARY_CSV,
    [
      'config_id',
      'ui_method',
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
    ],
    summary.map((s) => ({
      ...s,
      psnr_mean: s.psnr_mean == null ? '' : s.psnr_mean.toFixed(6),
      psnr_std: s.psnr_std == null ? '' : s.psnr_std.toFixed(6),
      ssim_mean: s.ssim_mean == null ? '' : s.ssim_mean.toFixed(6),
      ssim_std: s.ssim_std == null ? '' : s.ssim_std.toFixed(6),
    }))
  );
  return summary;
}

function failedRecord(partial, error) {
  return {
    source_image: partial.source_image || '',
    reference_image: partial.reference_image || '',
    degradation: partial.degradation || '',
    config_id: partial.config_id || '',
    ui_method: partial.ui_method || '',
    auto_recommended_method: partial.auto_recommended_method || '',
    resolved_params: partial.resolved_params || null,
    original_metrics: partial.original_metrics || emptyMetrics(),
    processed_metrics: partial.processed_metrics || emptyMetrics(),
    psnr_db: null,
    ssim: null,
    processing_time_ms: partial.processing_time_ms == null ? null : partial.processing_time_ms,
    engine_duration_ms: partial.engine_duration_ms == null ? null : partial.engine_duration_ms,
    status: 'failed',
    error: error || 'unknown error',
  };
}

async function getState(page) {
  return page.evaluate(() => window.LumaTraceApp.getState());
}

async function setSliders(page, sliders) {
  for (const id of ['brightness', 'contrast', 'saturation', 'sharpness']) {
    const value = sliders[id];
    await page.$eval(
      `#${id}`,
      (el, v) => {
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      },
      value
    );
  }
}

async function readUiBundle(page) {
  return page.evaluate(() => {
    const selected = document.querySelector('.method.selected');
    const rec = document.getElementById('rec-title');
    const sliders = {
      brightness: +(document.getElementById('brightness') || {}).value || 0,
      contrast: +(document.getElementById('contrast') || {}).value || 0,
      saturation: +(document.getElementById('saturation') || {}).value || 0,
      sharpness: +(document.getElementById('sharpness') || {}).value || 0,
    };
    const labels = {
      brightness: (document.getElementById('brightness-val') || {}).textContent || '',
      contrast: (document.getElementById('contrast-val') || {}).textContent || '',
      saturation: (document.getElementById('saturation-val') || {}).textContent || '',
      sharpness: (document.getElementById('sharpness-val') || {}).textContent || '',
    };
    const state = window.LumaTraceApp.getState();
    const recMethod = rec && rec.dataset ? rec.dataset.method || '' : '';
    const planMethod = state.selectedMethod === 'auto' ? recMethod || 'balanced' : state.selectedMethod;
    const planned = window.LumaTrace.planUiEnhancementSteps(planMethod, sliders, {
      brightness: state.lastMetrics ? state.lastMetrics.brightness : 50,
    });
    return {
      selectedMethodAttr: selected ? selected.getAttribute('data-method') : null,
      recMethod,
      recTitle: rec ? rec.textContent : '',
      recText: (document.getElementById('rec-text') || {}).textContent || '',
      sliders,
      labels,
      planned,
      basicControlsVisible: state.basicControlsVisible,
      selectedMethod: state.selectedMethod,
      lastMetrics: state.lastMetrics,
    };
  });
}

function paramsMatch(got, expected) {
  if (!expected) return true;
  return (
    Number(got.brightness) === Number(expected.brightness) &&
    Number(got.contrast) === Number(expected.contrast) &&
    Number(got.saturation) === Number(expected.saturation) &&
    Number(got.sharpness) === Number(expected.sharpness)
  );
}

function buildSources(manifest, pilot) {
  const dark = (manifest.degradations || []).filter(
    (row) => row.tag === 'dark30' || row.tag === 'dark50'
  );
  dark.sort((a, b) => String(a.output_filename).localeCompare(String(b.output_filename), 'en'));
  let rows = dark;
  if (pilot) {
    const d30 = dark.filter((r) => r.tag === 'dark30');
    const d50 = dark.filter((r) => r.tag === 'dark50');
    const picked = [];
    if (d30[0]) picked.push(d30[0]);
    const same50 = d50.find((r) => r.reference_filename === (d30[0] && d30[0].reference_filename));
    if (same50) picked.push(same50);
    const next30 = d30.find((r) => r.reference_filename !== (d30[0] && d30[0].reference_filename));
    if (next30 && picked.length < PILOT_LIMIT) picked.push(next30);
    while (picked.length < PILOT_LIMIT && d50[picked.length]) {
      const extra = d50.find((r) => !picked.includes(r));
      if (!extra) break;
      picked.push(extra);
    }
    rows = picked.slice(0, PILOT_LIMIT);
  }

  return rows.map((row) => {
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
      sourcePath,
      referencePath,
      tag: row.tag,
      degradeParams: row.parameters,
    };
  });
}

function buildJobs(sources) {
  const jobs = [];
  for (const src of sources) {
    for (const cfg of CONFIGS) {
      jobs.push({ ...src, config: cfg });
    }
  }
  return jobs;
}

function computeAutoEval(results) {
  const bySource = {};
  for (const r of results) {
    if (!bySource[r.source_image]) bySource[r.source_image] = [];
    bySource[r.source_image].push(r);
  }
  const out = [];
  for (const source of Object.keys(bySource).sort()) {
    const rows = bySource[source];
    const complete = CONFIGS.every((c) => rows.some((r) => r.config_id === c.id));
    if (!complete) continue;
    const ok = rows.filter((r) => r.status === 'ok' && parseNumber(r.psnr_db) != null);
    const autoRow = rows.find((r) => r.config_id === 'auto');
    let best = null;
    for (const r of ok) {
      const p = parseNumber(r.psnr_db);
      if (!best || p > parseNumber(best.psnr_db)) best = r;
    }
    const recommended = (autoRow && autoRow.auto_recommended_method) || '';
    const bestMethod = best ? best.ui_method : '';
    out.push({
      source_image: source,
      reference_image: rows[0].reference_image,
      degradation: rows[0].degradation,
      auto_recommended_method: recommended,
      auto_psnr: autoRow && autoRow.status === 'ok' ? autoRow.psnr_db : null,
      auto_ssim: autoRow && autoRow.status === 'ok' ? autoRow.ssim : null,
      auto_status: autoRow ? autoRow.status : 'missing',
      best_config_id: best ? best.config_id : '',
      best_ui_method: bestMethod,
      best_psnr: best ? best.psnr_db : null,
      best_ssim: best ? best.ssim : null,
      auto_is_best_psnr: !!(best && autoRow && best.config_id === 'auto'),
      auto_method_matches_best: !!(recommended && bestMethod && recommended === bestMethod),
      n_ok: ok.length,
    });
  }
  return out;
}

async function processOne(page, baseUrl, job) {
  const cfg = job.config;
  const outName = `${exportStem(job.source, cfg.id)}.png`;
  const restoredPath = path.join(RESTORED_DIR, outName);
  const evidence = {
    source_image: job.source,
    reference_image: job.reference,
    config_id: cfg.id,
    started_at: new Date().toISOString(),
  };

  await page.goto(`${baseUrl}/frontend/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.LumaTrace && window.LumaTraceApp, null, { timeout: 30000 });

  await page.click('button.nav-btn[data-page="upload"]');
  await page.setInputFiles('#file-input', job.sourcePath);
  await page.waitForFunction(
    (name) => {
      const s = window.LumaTraceApp.getState();
      return s.hasOriginal && s.imageName === name && s.width > 0;
    },
    job.stem,
    { timeout: 30000 }
  );

  const uploaded = await getState(page);
  evidence.upload = {
    imageName: uploaded.imageName,
    width: uploaded.width,
    height: uploaded.height,
    fileTag: await page.$eval('#file-tag', (el) => el.textContent),
  };
  if (uploaded.width !== 1024 || uploaded.height !== 1024) {
    throw Object.assign(new Error(`unexpected upload size ${uploaded.width}x${uploaded.height}`), {
      evidence,
    });
  }

  await page.click('button.nav-btn[data-page="methods"]');
  await page.click(`.method[data-method="${cfg.uiMethod}"]`);
  await setSliders(page, cfg.sliders);

  const beforeApply = await readUiBundle(page);
  evidence.beforeApply = beforeApply;

  if (beforeApply.selectedMethodAttr !== cfg.uiMethod || beforeApply.selectedMethod !== cfg.uiMethod) {
    throw Object.assign(
      new Error(`UI did not select ${cfg.uiMethod} (got ${beforeApply.selectedMethodAttr})`),
      { evidence }
    );
  }
  for (const id of ['brightness', 'contrast', 'saturation', 'sharpness']) {
    if (Number(beforeApply.sliders[id]) !== Number(cfg.sliders[id])) {
      throw Object.assign(
        new Error(`slider ${id}=${beforeApply.sliders[id]}, expected ${cfg.sliders[id]}`),
        { evidence }
      );
    }
  }
  if (!beforeApply.basicControlsVisible) {
    throw Object.assign(new Error('basic-controls not visible for a basic method'), { evidence });
  }

  const planned = beforeApply.planned && beforeApply.planned[0];
  if (!planned || planned.methodId !== 'basic-adjust') {
    throw Object.assign(
      new Error(`planner did not map to basic-adjust (got ${planned && planned.methodId})`),
      { evidence }
    );
  }
  if (cfg.expectedResolved && !paramsMatch(planned.params, cfg.expectedResolved)) {
    throw Object.assign(
      new Error(
        `resolved params ${JSON.stringify(planned.params)} != ${JSON.stringify(cfg.expectedResolved)}`
      ),
      { evidence }
    );
  }
  if (cfg.uiMethod !== 'auto' && planned.uiMethod !== cfg.uiMethod) {
    throw Object.assign(
      new Error(`planner uiMethod=${planned.uiMethod}, expected ${cfg.uiMethod}`),
      { evidence }
    );
  }

  const autoRecommended = cfg.uiMethod === 'auto' ? beforeApply.recMethod || '' : '';
  if (cfg.uiMethod === 'auto' && !autoRecommended) {
    throw Object.assign(new Error('Auto recommendation missing on rec-title[data-method]'), {
      evidence,
    });
  }
  if (cfg.uiMethod === 'auto' && planned.uiMethod !== autoRecommended) {
    throw Object.assign(
      new Error(`Auto planned uiMethod=${planned.uiMethod} != recommendation ${autoRecommended}`),
      { evidence }
    );
  }

  const t0 = Date.now();
  await page.click('#apply-method');
  try {
    await page.waitForFunction(
      () => {
        const s = window.LumaTraceApp.getState();
        if (s.processing) return false;
        if (s.lastResultOk === true && s.hasProcessed) return true;
        if (s.statusMode === 'error') return true;
        return false;
      },
      null,
      { timeout: APPLY_TIMEOUT_MS }
    );
  } catch (err) {
    evidence.afterApply = await getState(page).catch(() => null);
    throw Object.assign(new Error(`apply timed out: ${err.message}`), { evidence });
  }
  const wallMs = Date.now() - t0;

  const afterApply = await getState(page);
  const afterUi = await readUiBundle(page);
  evidence.afterApply = {
    selectedMethod: afterApply.selectedMethod,
    lastResultOk: afterApply.lastResultOk,
    hasProcessed: afterApply.hasProcessed,
    processedWidth: afterApply.processedWidth,
    processedHeight: afterApply.processedHeight,
    lastDurationMs: afterApply.lastDurationMs,
    toastText: afterApply.toastText,
    exportStatus: afterApply.exportStatus,
    statusMode: afterApply.statusMode,
    wallMs,
    planned: afterUi.planned,
    recMethod: afterUi.recMethod,
  };

  if (afterApply.statusMode === 'error' || afterApply.lastResultOk !== true || !afterApply.hasProcessed) {
    throw Object.assign(
      new Error(afterApply.toastText || afterApply.statusText || 'processing failed'),
      { evidence, processing_time_ms: wallMs, engine_duration_ms: afterApply.lastDurationMs }
    );
  }
  if (afterApply.selectedMethod !== cfg.uiMethod) {
    throw Object.assign(new Error(`after apply, selectedMethod=${afterApply.selectedMethod}`), {
      evidence,
      processing_time_ms: wallMs,
      engine_duration_ms: afterApply.lastDurationMs,
    });
  }
  if (afterApply.processedWidth !== 1024 || afterApply.processedHeight !== 1024) {
    throw Object.assign(
      new Error(`processed size ${afterApply.processedWidth}x${afterApply.processedHeight}`),
      { evidence, processing_time_ms: wallMs, engine_duration_ms: afterApply.lastDurationMs }
    );
  }

  evidence.methodConfirmation = {
    selectedMethod: afterApply.selectedMethod,
    plannedMethodId: planned.methodId,
    plannedUiMethod: planned.uiMethod,
    plannedParams: planned.params,
    autoRecommended,
    toastText: afterApply.toastText,
    lastResultOk: afterApply.lastResultOk,
  };

  await page.click('button.nav-btn[data-page="compare"]');
  await page.waitForFunction(
    () => {
      const s = window.LumaTraceApp.getState();
      return s.qualityMetricsStatus === 'ready' || s.qualityMetricsStatus === 'error';
    },
    null,
    { timeout: METRICS_TIMEOUT_MS }
  );
  const qm = await getState(page);
  evidence.compare = {
    qualityMetricsStatus: qm.qualityMetricsStatus,
    qualityStatusText: qm.qualityStatusText,
    qualityRows: qm.qualityRows,
  };
  if (qm.qualityMetricsStatus !== 'ready') {
    throw Object.assign(new Error(qm.qualityStatusText || 'quality metrics not ready'), {
      evidence,
      processing_time_ms: wallMs,
      engine_duration_ms: afterApply.lastDurationMs,
    });
  }

  const originalMetrics = metricsFromQm(qm, 'original');
  const processedMetrics = metricsFromQm(qm, 'processed');

  await page.click('button.nav-btn[data-page="export"]');
  await page.selectOption('#export-format', 'image/png');
  await page.fill('#export-name', exportStem(job.source, cfg.id));
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.click('#download-btn'),
  ]);
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  await download.saveAs(restoredPath);
  if (!fs.existsSync(restoredPath) || fs.statSync(restoredPath).size < 100) {
    throw Object.assign(new Error('exported PNG missing or empty'), {
      evidence,
      processing_time_ms: wallMs,
      engine_duration_ms: afterApply.lastDurationMs,
      original_metrics: originalMetrics,
      processed_metrics: processedMetrics,
    });
  }

  if (path.resolve(job.referencePath) === path.resolve(job.sourcePath)) {
    throw Object.assign(new Error('refusing to score against the degraded input'), {
      evidence,
      processing_time_ms: wallMs,
      engine_duration_ms: afterApply.lastDurationMs,
      original_metrics: originalMetrics,
      processed_metrics: processedMetrics,
    });
  }

  const scored = scoreAgainstReference(job.referencePath, restoredPath);
  evidence.psnrSsim = scored;
  if (!scored.ok) {
    throw Object.assign(new Error(scored.error || 'PSNR/SSIM failed'), {
      evidence,
      processing_time_ms: wallMs,
      engine_duration_ms: afterApply.lastDurationMs,
      original_metrics: originalMetrics,
      processed_metrics: processedMetrics,
    });
  }

  evidence.finished_at = new Date().toISOString();
  evidence.scored_against = job.reference;
  evidence.not_scored_against = job.source;
  evidence.export_file = outName;

  return {
    record: {
      source_image: job.source,
      reference_image: job.reference,
      degradation: job.tag,
      config_id: cfg.id,
      ui_method: cfg.uiMethod === 'auto' ? autoRecommended || 'auto' : cfg.uiMethod,
      auto_recommended_method: autoRecommended,
      resolved_params: planned.params,
      original_metrics: originalMetrics,
      processed_metrics: processedMetrics,
      psnr_db: scored.psnr_db_text || scored.psnr_db,
      ssim: typeof scored.ssim === 'number' ? scored.ssim.toFixed(6) : scored.ssim,
      processing_time_ms: wallMs,
      engine_duration_ms: afterApply.lastDurationMs,
      status: 'ok',
      error: '',
      export_file: outName,
    },
    evidence,
  };
}

async function main() {
  const pilot = isPilot();
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const sources = buildSources(manifest, pilot);
  const jobs = buildJobs(sources);
  fs.mkdirSync(RESTORED_DIR, { recursive: true });

  let results = loadJson(RESULTS_JSON, []);
  if (!Array.isArray(results)) results = [];
  let evidence = loadJson(EVIDENCE_JSON, []);
  if (!Array.isArray(evidence)) evidence = [];
  let autoEval = loadJson(AUTO_JSON, []);
  if (!Array.isArray(autoEval)) autoEval = [];

  console.log(
    `E1 ${pilot ? 'pilot' : 'full'}: ${sources.length} image(s) × ${CONFIGS.length} configs = ${jobs.length} run(s)`
  );
  sources.forEach((s, i) => console.log(`  ${i + 1}. ${s.source} → ref ${s.reference}`));

  const { server, baseUrl } = await startDevServer();
  console.log('dev server', baseUrl);

  const playwright = await ensurePlaywright();
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  try {
    for (const job of jobs) {
      const key = recordKey(job.source, job.config.id);
      const outName = `${exportStem(job.source, job.config.id)}.png`;
      const restoredPath = path.join(RESTORED_DIR, outName);
      const existing = results.find(
        (r) => r.source_image === job.source && r.config_id === job.config.id && r.status === 'ok'
      );
      if (existing && fs.existsSync(restoredPath)) {
        console.log(`[RESUME] skip ${key}`);
        continue;
      }
      if (existing && !fs.existsSync(restoredPath)) {
        results = results.filter(
          (r) => !(r.source_image === job.source && r.config_id === job.config.id && r.status === 'ok')
        );
      }

      console.log(`[RUN] ${key}`);
      try {
        const { record, evidence: ev } = await processOne(page, baseUrl, job);
        results = results.filter(
          (r) => !(r.source_image === job.source && r.config_id === job.config.id)
        );
        results.push(record);
        evidence = evidence.filter(
          (e) => !(e.source_image === job.source && e.config_id === job.config.id)
        );
        evidence.push({ ...ev, pageErrors: pageErrors.slice() });
        autoEval = computeAutoEval(results);
        persist(results, evidence, autoEval);
        console.log(
          `[OK] ${key} PSNR=${record.psnr_db} SSIM=${record.ssim} wall=${record.processing_time_ms}ms` +
            (record.auto_recommended_method ? ` auto→${record.auto_recommended_method}` : '')
        );
      } catch (err) {
        const extra = err && err.evidence ? err.evidence : {};
        const record = failedRecord(
          {
            source_image: job.source,
            reference_image: job.reference,
            degradation: job.tag,
            config_id: job.config.id,
            ui_method: job.config.uiMethod,
            processing_time_ms: extra.processing_time_ms,
            engine_duration_ms: extra.engine_duration_ms,
            original_metrics: extra.original_metrics,
            processed_metrics: extra.processed_metrics,
          },
          err && err.message ? err.message : String(err)
        );
        results = results.filter(
          (r) => !(r.source_image === job.source && r.config_id === job.config.id)
        );
        results.push(record);
        evidence = evidence.filter(
          (e) => !(e.source_image === job.source && e.config_id === job.config.id)
        );
        evidence.push({
          source_image: job.source,
          reference_image: job.reference,
          config_id: job.config.id,
          error: record.error,
          pageErrors: pageErrors.slice(),
          ...extra,
        });
        autoEval = computeAutoEval(results);
        persist(results, evidence, autoEval);
        console.error(`[FAIL] ${key} — ${record.error}`);
      }
      pageErrors.length = 0;
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }

  const summary = writeSummary(results);
  autoEval = computeAutoEval(results);
  writeJson(AUTO_JSON, autoEval);

  const ok = results.filter((r) => r.status === 'ok').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log('');
  console.log(`E1 ${pilot ? 'pilot' : 'full'} summary`);
  console.log(`Processed ok: ${ok}`);
  console.log(`Failed: ${failed}`);
  for (const s of summary) {
    console.log(`  ${s.config_id}: PSNR ${s.psnr_report}; SSIM ${s.ssim_report}`);
  }
  console.log(`Results: ${RESULTS_CSV}`);
  console.log(`Summary: ${SUMMARY_CSV}`);
  console.log(`Exports: ${RESTORED_DIR}`);

  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
