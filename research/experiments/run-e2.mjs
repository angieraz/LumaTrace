/**
 * LumaTrace Chapter 4 — E2 CLAHE parameter evaluation.
 *
 * Drives the real production UI. Clip Limit and Tile Grid Size are set on the
 * CLAHE sliders; Apply goes through #apply-method. PSNR/SSIM vs the pristine
 * reference only. Photometric RMS / Immerkaer / clipping come from the
 * research toolkit on the exported PNG (or the unprocessed input for baselines).
 *
 * Does not call engine.runMethod from Node. Does not modify production code.
 *
 *   node research/experiments/run-e2.mjs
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
  emptyMetrics,
  ensurePlaywright,
  loadJson,
  metricsFromQm,
  parseNumber,
  pythonCmd,
  sampleMeanStd,
  scoreAgainstReference,
  startDevServer,
  writeCsv,
  writeJson,
} from './browser_harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, 'E2');
const RESTORED_DIR = path.join(OUT_DIR, 'restored');
const RESULTS_JSON = path.join(OUT_DIR, 'results.json');
const RESULTS_CSV = path.join(OUT_DIR, 'results.csv');
const EVIDENCE_JSON = path.join(OUT_DIR, 'evidence.json');
const BASELINES_JSON = path.join(OUT_DIR, 'baselines.json');
const BASELINES_CSV = path.join(OUT_DIR, 'baselines.csv');
const SUMMARY_JSON = path.join(OUT_DIR, 'summary.json');
const SUMMARY_CSV = path.join(OUT_DIR, 'summary.csv');
const INTEGRITY_JSON = path.join(OUT_DIR, 'integrity_snapshot.json');
const E1_DIR = path.join(__dirname, 'E1');

const APPLY_TIMEOUT_MS = 120000;
const METRICS_TIMEOUT_MS = 30000;
const SELECTED_TAGS = ['dark30', 'dark50'];

/**
 * UI (frontend/index.html + core/methods/clahe.js):
 *   #clip-limit min=1 max=40 step=0.5 default=2
 *   #tile-grid-size min=2 max=16 step=1 integer default=8
 * All 9 grid points are inside those ranges. Production code is not changed.
 */
const CLIP_LIMITS = [2, 4, 8];
const TILE_SIZES = [4, 8, 16];
const CONFIGS = CLIP_LIMITS.flatMap((clipLimit) =>
  TILE_SIZES.map((tileGridSize) => ({
    id: `clahe_c${clipLimit}_t${tileGridSize}`,
    uiMethod: 'clahe',
    clipLimit,
    tileGridSize,
  }))
);

const RESULT_CSV_FIELDS = [
  'record_id',
  'record_type',
  'source_image',
  'reference_image',
  'degradation',
  'config_id',
  'clip_limit',
  'tile_grid_size',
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
  'rms_contrast',
  'immerkaer_sigma',
  'near_black_pct',
  'near_white_pct',
  'delta_psnr_db',
  'delta_ssim',
  'delta_rms_contrast',
  'delta_immerkaer_sigma',
  'delta_near_black_pct',
  'delta_near_white_pct',
  'processing_time_ms',
  'engine_duration_ms',
  'export_file',
  'status',
  'error',
];

const BASELINE_CSV_FIELDS = [
  'record_id',
  'record_type',
  'source_image',
  'reference_image',
  'degradation',
  'psnr_db',
  'ssim',
  'rms_contrast',
  'immerkaer_sigma',
  'near_black_pct',
  'near_white_pct',
  'near_black_count',
  'near_white_count',
  'status',
  'error',
];

function sha256File(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function claheRecordId(source, cfg) {
  return `${path.basename(source, '.png')}::${cfg.id}`;
}

function baselineRecordId(source) {
  return `${path.basename(source, '.png')}::baseline`;
}

function exportStem(source, configIdValue) {
  return `${path.basename(source, '.png')}__cfg-${configIdValue}`;
}

function fmtNum(value, digits) {
  if (value == null || !Number.isFinite(Number(value))) return '';
  return Number(value).toFixed(digits);
}

function scoredPhotometric(scored) {
  return {
    rms_contrast: scored.rms_contrast == null ? null : Number(scored.rms_contrast),
    immerkaer_sigma: scored.immerkaer_sigma == null ? null : Number(scored.immerkaer_sigma),
    near_black_pct: scored.near_black_pct == null ? null : Number(scored.near_black_pct),
    near_white_pct: scored.near_white_pct == null ? null : Number(scored.near_white_pct),
    near_black_count: scored.near_black_count == null ? null : Number(scored.near_black_count),
    near_white_count: scored.near_white_count == null ? null : Number(scored.near_white_count),
    opaque_count: scored.opaque_count == null ? null : Number(scored.opaque_count),
  };
}

function deltaAgainst(baseline, scored) {
  if (!baseline || baseline.status !== 'ok') {
    return {
      delta_psnr_db: null,
      delta_ssim: null,
      delta_rms_contrast: null,
      delta_immerkaer_sigma: null,
      delta_near_black_pct: null,
      delta_near_white_pct: null,
    };
  }
  const sub = (a, b) => {
    const x = parseNumber(a);
    const y = parseNumber(b);
    if (x == null || y == null) return null;
    return x - y;
  };
  return {
    delta_psnr_db: sub(scored.psnr_db, baseline.psnr_db),
    delta_ssim: sub(scored.ssim, baseline.ssim),
    delta_rms_contrast: sub(scored.rms_contrast, baseline.rms_contrast),
    delta_immerkaer_sigma: sub(scored.immerkaer_sigma, baseline.immerkaer_sigma),
    delta_near_black_pct: sub(scored.near_black_pct, baseline.near_black_pct),
    delta_near_white_pct: sub(scored.near_white_pct, baseline.near_white_pct),
  };
}

function rowFromRecord(record) {
  const orig = record.original_metrics || emptyMetrics();
  const proc = record.processed_metrics || emptyMetrics();
  return {
    record_id: record.record_id || '',
    record_type: record.record_type || 'clahe',
    source_image: record.source_image || '',
    reference_image: record.reference_image || '',
    degradation: record.degradation || '',
    config_id: record.config_id || '',
    clip_limit: record.clip_limit == null ? '' : record.clip_limit,
    tile_grid_size: record.tile_grid_size == null ? '' : record.tile_grid_size,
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
    rms_contrast: record.rms_contrast == null ? '' : fmtNum(record.rms_contrast, 6),
    immerkaer_sigma: record.immerkaer_sigma == null ? '' : fmtNum(record.immerkaer_sigma, 6),
    near_black_pct: record.near_black_pct == null ? '' : fmtNum(record.near_black_pct, 6),
    near_white_pct: record.near_white_pct == null ? '' : fmtNum(record.near_white_pct, 6),
    delta_psnr_db: record.delta_psnr_db == null ? '' : fmtNum(record.delta_psnr_db, 6),
    delta_ssim: record.delta_ssim == null ? '' : fmtNum(record.delta_ssim, 6),
    delta_rms_contrast: record.delta_rms_contrast == null ? '' : fmtNum(record.delta_rms_contrast, 6),
    delta_immerkaer_sigma: record.delta_immerkaer_sigma == null ? '' : fmtNum(record.delta_immerkaer_sigma, 6),
    delta_near_black_pct: record.delta_near_black_pct == null ? '' : fmtNum(record.delta_near_black_pct, 6),
    delta_near_white_pct: record.delta_near_white_pct == null ? '' : fmtNum(record.delta_near_white_pct, 6),
    processing_time_ms: record.processing_time_ms == null ? '' : record.processing_time_ms,
    engine_duration_ms: record.engine_duration_ms == null ? '' : record.engine_duration_ms,
    export_file: record.export_file || '',
    status: record.status || '',
    error: record.error || '',
  };
}

function rowFromBaseline(record) {
  return {
    record_id: record.record_id || '',
    record_type: 'baseline',
    source_image: record.source_image || '',
    reference_image: record.reference_image || '',
    degradation: record.degradation || '',
    psnr_db: record.psnr_db == null ? '' : record.psnr_db,
    ssim: record.ssim == null ? '' : record.ssim,
    rms_contrast: record.rms_contrast == null ? '' : fmtNum(record.rms_contrast, 6),
    immerkaer_sigma: record.immerkaer_sigma == null ? '' : fmtNum(record.immerkaer_sigma, 6),
    near_black_pct: record.near_black_pct == null ? '' : fmtNum(record.near_black_pct, 6),
    near_white_pct: record.near_white_pct == null ? '' : fmtNum(record.near_white_pct, 6),
    near_black_count: record.near_black_count == null ? '' : record.near_black_count,
    near_white_count: record.near_white_count == null ? '' : record.near_white_count,
    status: record.status || '',
    error: record.error || '',
  };
}

function persist(results, evidence, baselines) {
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  writeJson(RESULTS_JSON, results);
  writeCsv(RESULTS_CSV, RESULT_CSV_FIELDS, results.map(rowFromRecord));
  writeJson(EVIDENCE_JSON, evidence);
  writeJson(BASELINES_JSON, baselines);
  writeCsv(BASELINES_CSV, BASELINE_CSV_FIELDS, baselines.map(rowFromBaseline));
  writeSummary(results, baselines);
}

function metricBlock(label, values) {
  const stats = sampleMeanStd(values.filter((v) => v != null));
  return {
    [`${label}_report`]: stats.report,
    [`${label}_mean`]: stats.mean,
    [`${label}_std`]: stats.std,
    [`${label}_n`]: stats.n,
  };
}

function writeSummary(results, baselines) {
  const ok = results.filter((r) => r.status === 'ok');
  const rows = [];

  function pushGroup(scope, tag, cfg, chunk, nFailed) {
    rows.push({
      scope,
      degradation: tag,
      config_id: cfg ? cfg.id : 'baseline',
      clip_limit: cfg ? cfg.clipLimit : '',
      tile_grid_size: cfg ? cfg.tileGridSize : '',
      n_ok: chunk.length,
      n_failed: nFailed,
      ...metricBlock('psnr', chunk.map((r) => parseNumber(r.psnr_db))),
      ...metricBlock('ssim', chunk.map((r) => parseNumber(r.ssim))),
      ...metricBlock('rms', chunk.map((r) => parseNumber(r.rms_contrast))),
      ...metricBlock('immerkaer', chunk.map((r) => parseNumber(r.immerkaer_sigma))),
      ...metricBlock('near_black', chunk.map((r) => parseNumber(r.near_black_pct))),
      ...metricBlock('near_white', chunk.map((r) => parseNumber(r.near_white_pct))),
      ...metricBlock('delta_psnr', chunk.map((r) => parseNumber(r.delta_psnr_db))),
      ...metricBlock('delta_ssim', chunk.map((r) => parseNumber(r.delta_ssim))),
      ...metricBlock('delta_rms', chunk.map((r) => parseNumber(r.delta_rms_contrast))),
      ...metricBlock('delta_immerkaer', chunk.map((r) => parseNumber(r.delta_immerkaer_sigma))),
    });
  }

  const okBase = (baselines || []).filter((b) => b.status === 'ok');
  pushGroup('baseline', 'all', null, okBase, (baselines || []).filter((b) => b.status !== 'ok').length);
  for (const tag of SELECTED_TAGS) {
    const chunk = okBase.filter((b) => b.degradation === tag);
    pushGroup(
      'baseline_by_tag',
      tag,
      null,
      chunk,
      (baselines || []).filter((b) => b.degradation === tag && b.status !== 'ok').length
    );
  }

  for (const cfg of CONFIGS) {
    const chunk = ok.filter((r) => r.config_id === cfg.id);
    const nFailed = results.filter((r) => r.config_id === cfg.id && r.status === 'failed').length;
    pushGroup('config', 'all', cfg, chunk, nFailed);
    for (const tag of SELECTED_TAGS) {
      const sub = chunk.filter((r) => r.degradation === tag);
      const fail = results.filter(
        (r) => r.config_id === cfg.id && r.degradation === tag && r.status === 'failed'
      ).length;
      pushGroup('config_by_tag', tag, cfg, sub, fail);
    }
  }

  writeJson(SUMMARY_JSON, rows);
  const csvFields = [
    'scope',
    'degradation',
    'config_id',
    'clip_limit',
    'tile_grid_size',
    'n_ok',
    'n_failed',
    'psnr_report',
    'psnr_mean',
    'psnr_std',
    'ssim_report',
    'ssim_mean',
    'ssim_std',
    'rms_report',
    'rms_mean',
    'rms_std',
    'immerkaer_report',
    'immerkaer_mean',
    'immerkaer_std',
    'near_black_report',
    'near_black_mean',
    'near_black_std',
    'near_white_report',
    'near_white_mean',
    'near_white_std',
    'delta_psnr_report',
    'delta_psnr_mean',
    'delta_psnr_std',
    'delta_ssim_report',
    'delta_ssim_mean',
    'delta_ssim_std',
    'delta_rms_report',
    'delta_rms_mean',
    'delta_rms_std',
    'delta_immerkaer_report',
    'delta_immerkaer_mean',
    'delta_immerkaer_std',
  ];
  writeCsv(
    SUMMARY_CSV,
    csvFields,
    rows.map((s) => {
      const out = { ...s };
      for (const key of Object.keys(out)) {
        if (typeof out[key] === 'number' && !Number.isInteger(out[key])) {
          out[key] = out[key].toFixed(6);
        }
      }
      return out;
    })
  );
  return rows;
}

function failedRecord(partial, error) {
  return {
    record_id: partial.record_id || claheRecordId(partial.source_image, { id: partial.config_id }),
    record_type: 'clahe',
    source_image: partial.source_image || '',
    reference_image: partial.reference_image || '',
    degradation: partial.degradation || '',
    config_id: partial.config_id || '',
    clip_limit: partial.clip_limit,
    tile_grid_size: partial.tile_grid_size,
    ui_method: 'clahe',
    original_metrics: partial.original_metrics || emptyMetrics(),
    processed_metrics: partial.processed_metrics || emptyMetrics(),
    psnr_db: null,
    ssim: null,
    rms_contrast: null,
    immerkaer_sigma: null,
    near_black_pct: null,
    near_white_pct: null,
    near_black_count: null,
    near_white_count: null,
    delta_psnr_db: null,
    delta_ssim: null,
    delta_rms_contrast: null,
    delta_immerkaer_sigma: null,
    delta_near_black_pct: null,
    delta_near_white_pct: null,
    processing_time_ms: partial.processing_time_ms == null ? null : partial.processing_time_ms,
    engine_duration_ms: partial.engine_duration_ms == null ? null : partial.engine_duration_ms,
    export_file: partial.export_file || '',
    status: 'failed',
    error: error || 'unknown error',
  };
}

async function getState(page) {
  return page.evaluate(() => window.LumaTraceApp.getState());
}

async function setClaheParams(page, clipLimit, tileGridSize) {
  await page.$eval(
    '#clip-limit',
    (el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    clipLimit
  );
  await page.$eval(
    '#tile-grid-size',
    (el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    tileGridSize
  );
}

async function readClaheBundle(page) {
  return page.evaluate(() => {
    const selected = document.querySelector('.method.selected');
    const clipEl = document.getElementById('clip-limit');
    const tileEl = document.getElementById('tile-grid-size');
    const params = window.LumaTraceApp.readClaheParams();
    const planned = window.LumaTrace.planUiEnhancementSteps('clahe', params, {});
    const state = window.LumaTraceApp.getState();
    return {
      selectedMethodAttr: selected ? selected.getAttribute('data-method') : null,
      clipSlider: clipEl ? +clipEl.value : null,
      tileSlider: tileEl ? +tileEl.value : null,
      clipLabel: (document.getElementById('clip-limit-val') || {}).textContent || '',
      tileLabel: (document.getElementById('tile-grid-size-val') || {}).textContent || '',
      params,
      planned,
      claheControlsVisible: state.claheControlsVisible,
      basicControlsVisible: state.basicControlsVisible,
      selectedMethod: state.selectedMethod,
      claheParams: state.claheParams,
    };
  });
}

function buildSources(manifest) {
  const rows = (manifest.degradations || []).filter((row) => SELECTED_TAGS.includes(row.tag));
  rows.sort((a, b) => String(a.output_filename).localeCompare(String(b.output_filename), 'en'));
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

function snapshotIntegrity() {
  const files = [
    path.join(E1_DIR, 'results.json'),
    path.join(E1_DIR, 'results.csv'),
    path.join(E1_DIR, 'summary.csv'),
    path.join(E1_DIR, 'AUDIT.md'),
    MANIFEST_PATH,
  ];
  const snapshot = {
    created_at: new Date().toISOString(),
    python: pythonCmd(),
    files: {},
  };
  for (const filePath of files) {
    snapshot.files[path.relative(ROOT, filePath).replace(/\\/g, '/')] = {
      exists: fs.existsSync(filePath),
      sha256: sha256File(filePath),
      bytes: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0,
    };
  }
  const dataFiles = fs.existsSync(DATA_DIR)
    ? fs.readdirSync(DATA_DIR).filter((n) => n.toLowerCase().endsWith('.png')).sort()
    : [];
  snapshot.data_png_count = dataFiles.length;
  snapshot.data_png_sha256 = {};
  for (const name of dataFiles) {
    snapshot.data_png_sha256[name] = sha256File(path.join(DATA_DIR, name));
  }
  return snapshot;
}

function computeBaselines(sources, existing) {
  const bySource = new Map();
  for (const row of existing || []) {
    if (row && row.source_image) bySource.set(row.source_image, row);
  }
  const out = [];
  for (const src of sources) {
    const prev = bySource.get(src.source);
    if (prev && prev.status === 'ok' && parseNumber(prev.psnr_db) != null) {
      out.push(prev);
      continue;
    }
    const scored = scoreAgainstReference(src.referencePath, src.sourcePath);
    if (!scored.ok) {
      out.push({
        record_id: baselineRecordId(src.source),
        record_type: 'baseline',
        source_image: src.source,
        reference_image: src.reference,
        degradation: src.tag,
        psnr_db: null,
        ssim: null,
        rms_contrast: null,
        immerkaer_sigma: null,
        near_black_pct: null,
        near_white_pct: null,
        near_black_count: null,
        near_white_count: null,
        status: 'failed',
        error: scored.error || 'baseline score failed',
      });
      continue;
    }
    const photo = scoredPhotometric(scored);
    out.push({
      record_id: baselineRecordId(src.source),
      record_type: 'baseline',
      source_image: src.source,
      reference_image: src.reference,
      degradation: src.tag,
      psnr_db: scored.psnr_db_text || scored.psnr_db,
      ssim: typeof scored.ssim === 'number' ? scored.ssim.toFixed(6) : scored.ssim,
      ...photo,
      scored_against: src.reference,
      not_scored_against: src.source,
      status: 'ok',
      error: '',
    });
  }
  return out;
}

async function ensureFrontend(page, baseUrl) {
  await page.goto(`${baseUrl}/frontend/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.LumaTrace && window.LumaTraceApp, null, { timeout: 30000 });
}

async function uploadSource(page, job) {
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
  if (uploaded.width !== 1024 || uploaded.height !== 1024) {
    throw new Error(`unexpected upload size ${uploaded.width}x${uploaded.height}`);
  }
  return uploaded;
}

async function processOne(page, job, baseline) {
  const cfg = job.config;
  const outName = `${exportStem(job.source, cfg.id)}.png`;
  const restoredPath = path.join(RESTORED_DIR, outName);
  const evidence = {
    source_image: job.source,
    reference_image: job.reference,
    config_id: cfg.id,
    clip_limit: cfg.clipLimit,
    tile_grid_size: cfg.tileGridSize,
    started_at: new Date().toISOString(),
  };

  const uploaded = await getState(page);
  evidence.upload = {
    imageName: uploaded.imageName,
    width: uploaded.width,
    height: uploaded.height,
    fileTag: await page.$eval('#file-tag', (el) => el.textContent).catch(() => ''),
  };
  if (uploaded.imageName !== job.stem) {
    throw Object.assign(new Error(`uploaded ${uploaded.imageName}, expected ${job.stem}`), { evidence });
  }

  await page.click('button.nav-btn[data-page="methods"]');
  await page.click('.method[data-method="clahe"]');
  await setClaheParams(page, cfg.clipLimit, cfg.tileGridSize);

  const beforeApply = await readClaheBundle(page);
  evidence.beforeApply = beforeApply;

  if (beforeApply.selectedMethodAttr !== 'clahe' || beforeApply.selectedMethod !== 'clahe') {
    throw Object.assign(
      new Error(`UI did not select clahe (got ${beforeApply.selectedMethodAttr})`),
      { evidence }
    );
  }
  if (!beforeApply.claheControlsVisible || beforeApply.basicControlsVisible) {
    throw Object.assign(new Error('clahe-controls not visible (or basic-controls still showing)'), {
      evidence,
    });
  }
  if (Number(beforeApply.params.clipLimit) !== Number(cfg.clipLimit)) {
    throw Object.assign(
      new Error(`clipLimit=${beforeApply.params.clipLimit}, expected ${cfg.clipLimit}`),
      { evidence }
    );
  }
  if (Number(beforeApply.params.tileGridSize) !== Number(cfg.tileGridSize)) {
    throw Object.assign(
      new Error(`tileGridSize=${beforeApply.params.tileGridSize}, expected ${cfg.tileGridSize}`),
      { evidence }
    );
  }
  const planned = beforeApply.planned && beforeApply.planned[0];
  if (!planned || planned.methodId !== 'clahe') {
    throw Object.assign(
      new Error(`planner did not map to clahe (got ${planned && planned.methodId})`),
      { evidence }
    );
  }
  if (
    Number(planned.params.clipLimit) !== Number(cfg.clipLimit) ||
    Number(planned.params.tileGridSize) !== Number(cfg.tileGridSize)
  ) {
    throw Object.assign(
      new Error(`planned params ${JSON.stringify(planned.params)} != ${cfg.clipLimit}/${cfg.tileGridSize}`),
      { evidence }
    );
  }

  const genBefore = (await getState(page)).processGeneration;
  const t0 = Date.now();
  await page.click('#apply-method');
  try {
    await page.waitForFunction(
      (prevGen) => {
        const s = window.LumaTraceApp.getState();
        if (s.processGeneration <= prevGen) return false;
        if (s.processing) return false;
        if (s.lastResultOk === true && s.hasProcessed) return true;
        if (s.statusMode === 'error') return true;
        return false;
      },
      genBefore,
      { timeout: APPLY_TIMEOUT_MS }
    );
  } catch (err) {
    evidence.afterApply = await getState(page).catch(() => null);
    throw Object.assign(new Error(`apply timed out: ${err.message}`), { evidence });
  }
  const wallMs = Date.now() - t0;

  const afterApply = await getState(page);
  const afterUi = await readClaheBundle(page);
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
    claheParams: afterUi.claheParams,
  };

  if (afterApply.statusMode === 'error' || afterApply.lastResultOk !== true || !afterApply.hasProcessed) {
    throw Object.assign(
      new Error(afterApply.toastText || afterApply.statusText || 'processing failed'),
      { evidence, processing_time_ms: wallMs, engine_duration_ms: afterApply.lastDurationMs }
    );
  }
  if (afterApply.selectedMethod !== 'clahe') {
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
    plannedParams: planned.params,
    uiClipLimit: afterUi.params.clipLimit,
    uiTileGridSize: afterUi.params.tileGridSize,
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

  const photo = scoredPhotometric(scored);
  const deltas = deltaAgainst(baseline, {
    psnr_db: scored.psnr_db,
    ssim: scored.ssim,
    ...photo,
  });

  evidence.finished_at = new Date().toISOString();
  evidence.scored_against = job.reference;
  evidence.not_scored_against = job.source;
  evidence.export_file = outName;
  evidence.recorded_params = { clipLimit: cfg.clipLimit, tileGridSize: cfg.tileGridSize };

  return {
    record: {
      record_id: claheRecordId(job.source, cfg),
      record_type: 'clahe',
      source_image: job.source,
      reference_image: job.reference,
      degradation: job.tag,
      config_id: cfg.id,
      clip_limit: cfg.clipLimit,
      tile_grid_size: cfg.tileGridSize,
      ui_method: 'clahe',
      original_metrics: originalMetrics,
      processed_metrics: processedMetrics,
      psnr_db: scored.psnr_db_text || scored.psnr_db,
      ssim: typeof scored.ssim === 'number' ? scored.ssim.toFixed(6) : scored.ssim,
      ...photo,
      ...deltas,
      processing_time_ms: wallMs,
      engine_duration_ms: afterApply.lastDurationMs,
      export_file: outName,
      status: 'ok',
      error: '',
    },
    evidence,
  };
}

async function main() {
  if (CONFIGS.length !== 9) {
    throw new Error(`expected 9 CLAHE configs, got ${CONFIGS.length}`);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const sources = buildSources(manifest);
  const jobs = buildJobs(sources);
  const expectedRuns = sources.length * CONFIGS.length;
  fs.mkdirSync(RESTORED_DIR, { recursive: true });

  if (!fs.existsSync(INTEGRITY_JSON)) {
    writeJson(INTEGRITY_JSON, snapshotIntegrity());
  }

  let results = loadJson(RESULTS_JSON, []);
  if (!Array.isArray(results)) results = [];
  let evidence = loadJson(EVIDENCE_JSON, []);
  if (!Array.isArray(evidence)) evidence = [];
  let baselines = loadJson(BASELINES_JSON, []);
  if (!Array.isArray(baselines)) baselines = [];

  console.log(`E2 CLAHE: ${sources.length} image(s) × ${CONFIGS.length} configs = ${expectedRuns} run(s)`);
  console.log(`Tags: ${SELECTED_TAGS.join(', ')}`);
  console.log(
    `Grid: clipLimit=[${CLIP_LIMITS.join(', ')}] × tileGridSize=[${TILE_SIZES.join(', ')}]`
  );
  sources.forEach((s, i) => console.log(`  ${i + 1}. ${s.source} → ref ${s.reference}`));

  console.log('Computing unprocessed baselines (not CLAHE runs)…');
  baselines = computeBaselines(sources, baselines);
  persist(results, evidence, baselines);
  const baseOk = baselines.filter((b) => b.status === 'ok').length;
  const baseFail = baselines.filter((b) => b.status !== 'ok').length;
  console.log(`Baselines ok: ${baseOk}; failed: ${baseFail}`);
  if (baseFail) {
    throw new Error('baseline scoring failed; refusing to start CLAHE runs');
  }
  const baselineBySource = new Map(baselines.map((b) => [b.source_image, b]));

  const { server, baseUrl } = await startDevServer();
  console.log('dev server', baseUrl);

  const playwright = await ensurePlaywright();
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  let loadedSource = null;
  let pageReady = false;

  try {
    for (const job of jobs) {
      const key = claheRecordId(job.source, job.config);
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
        if (!pageReady) {
          await ensureFrontend(page, baseUrl);
          pageReady = true;
          loadedSource = null;
        }
        if (loadedSource !== job.source) {
          await uploadSource(page, job);
          loadedSource = job.source;
        }
        const { record, evidence: ev } = await processOne(page, job, baselineBySource.get(job.source));
        results = results.filter(
          (r) => !(r.source_image === job.source && r.config_id === job.config.id)
        );
        results.push(record);
        evidence = evidence.filter(
          (e) => !(e.source_image === job.source && e.config_id === job.config.id)
        );
        evidence.push({ ...ev, pageErrors: pageErrors.slice() });
        persist(results, evidence, baselines);
        console.log(
          `[OK] ${key} PSNR=${record.psnr_db} SSIM=${record.ssim} ΔPSNR=${
            record.delta_psnr_db == null ? 'n/a' : Number(record.delta_psnr_db).toFixed(3)
          } wall=${record.processing_time_ms}ms`
        );
      } catch (err) {
        const extra = err && err.evidence ? err.evidence : {};
        const record = failedRecord(
          {
            record_id: key,
            source_image: job.source,
            reference_image: job.reference,
            degradation: job.tag,
            config_id: job.config.id,
            clip_limit: job.config.clipLimit,
            tile_grid_size: job.config.tileGridSize,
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
          clip_limit: job.config.clipLimit,
          tile_grid_size: job.config.tileGridSize,
          error: record.error,
          pageErrors: pageErrors.slice(),
          ...extra,
        });
        persist(results, evidence, baselines);
        console.error(`[FAIL] ${key} — ${record.error}`);
        pageReady = false;
        loadedSource = null;
      }
      pageErrors.length = 0;
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }

  const summary = writeSummary(results, baselines);
  const ok = results.filter((r) => r.status === 'ok').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log('');
  console.log('E2 CLAHE summary');
  console.log(`CLAHE runs ok: ${ok} / ${expectedRuns}`);
  console.log(`CLAHE runs failed: ${failed}`);
  console.log(`Baselines: ${baseOk} (not counted as CLAHE runs)`);
  for (const s of summary.filter((row) => row.scope === 'config')) {
    console.log(
      `  ${s.config_id}: PSNR ${s.psnr_report}; SSIM ${s.ssim_report}; ΔPSNR ${s.delta_psnr_report}`
    );
  }
  console.log(`Results: ${RESULTS_CSV}`);
  console.log(`Summary: ${SUMMARY_CSV}`);
  console.log(`Exports: ${RESTORED_DIR}`);

  const analysis = spawnSync(pythonCmd(), [path.join(__dirname, 'analyze_e2.py')], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: 'inherit',
  });
  if (analysis.status) {
    console.error(`analyze_e2.py exited ${analysis.status}`);
    process.exitCode = 1;
  }

  if (failed > 0 || ok !== expectedRuns) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
