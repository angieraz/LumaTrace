/**
 * LumaTrace Chapter 4 — E4 sharpening (Unsharp Mask).
 *
 * Drives the real production UI. Laplacian Sharpening is not registered and is
 * not simulated. Parameters are set on the visible Unsharp sliders; Apply uses
 * #apply-method. PSNR/SSIM vs the pristine reference only.
 *
 * Does not call engine.runMethod from Node. Does not modify production code.
 *
 *   node research/experiments/run-e4.mjs --pilot
 *   node research/experiments/run-e4.mjs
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
const PILOT = process.argv.includes('--pilot');
const E4_ROOT = path.join(__dirname, 'E4');
const OUT_DIR = PILOT ? path.join(E4_ROOT, 'pilot') : E4_ROOT;
const RESTORED_DIR = path.join(OUT_DIR, 'restored');
const BASELINES_DIR = path.join(OUT_DIR, 'baselines');
const RESULTS_JSON = path.join(OUT_DIR, 'results.json');
const RESULTS_CSV = path.join(OUT_DIR, 'results.csv');
const EVIDENCE_JSON = path.join(OUT_DIR, 'evidence.json');
const BASELINES_JSON = path.join(OUT_DIR, 'baselines.json');
const BASELINES_CSV = path.join(OUT_DIR, 'baselines.csv');
const SUMMARY_JSON = path.join(OUT_DIR, 'summary.json');
const SUMMARY_CSV = path.join(OUT_DIR, 'summary.csv');
const INTEGRITY_JSON = path.join(OUT_DIR, 'integrity_snapshot.json');
const READINESS_UI_JSON = path.join(OUT_DIR, 'readiness_ui.json');
const E1_DIR = path.join(__dirname, 'E1');
const E2_DIR = path.join(__dirname, 'E2');
const E3_DIR = path.join(__dirname, 'E3');

const APPLY_TIMEOUT_MS = 120000;
const METRICS_TIMEOUT_MS = 30000;
const SELECTED_TAGS = ['soft1_5'];
const PILOT_SOURCE = 'Aerial_view_of_a_forest_road_(Unsplash)__soft1_5.png';

/**
 * UI (frontend/index.html) — proposed amount/threshold are inside production ranges.
 *   #unsharp-radius min=3 max=9 step=2 default=5
 *   #unsharp-amount min=0.1 max=3 step=0.1 default=1
 *   #unsharp-threshold min=0 max=32 step=1 default=2
 * Laplacian Sharpening is not registered. Radius held at production default 5.
 */
const CONFIGS = [
  {
    id: 'usm_a1_t2',
    uiMethod: 'unsharp-mask',
    panel: 'unsharpControlsVisible',
    sliders: { 'unsharp-radius': 5, 'unsharp-amount': 1, 'unsharp-threshold': 2 },
    expected: { radius: 5, amount: 1, threshold: 2 },
  },
  {
    id: 'usm_a2_t2',
    uiMethod: 'unsharp-mask',
    panel: 'unsharpControlsVisible',
    sliders: { 'unsharp-radius': 5, 'unsharp-amount': 2, 'unsharp-threshold': 2 },
    expected: { radius: 5, amount: 2, threshold: 2 },
  },
  {
    id: 'usm_a2_t0',
    uiMethod: 'unsharp-mask',
    panel: 'unsharpControlsVisible',
    sliders: { 'unsharp-radius': 5, 'unsharp-amount': 2, 'unsharp-threshold': 0 },
    expected: { radius: 5, amount: 2, threshold: 0 },
  },
];

const RESULT_CSV_FIELDS = [
  'record_id',
  'record_type',
  'source_image',
  'reference_image',
  'degradation',
  'config_id',
  'ui_method',
  'radius',
  'amount',
  'threshold',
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
  'tenengrad',
  'p5',
  'p95',
  'p5_p95_span',
  'near_black_pct',
  'near_white_pct',
  'delta_psnr_db',
  'delta_ssim',
  'delta_immerkaer_sigma',
  'delta_tenengrad',
  'delta_rms_contrast',
  'delta_p5_p95_span',
  'mse_vs_degraded',
  'identical_to_degraded',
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
  'tenengrad',
  'p5',
  'p95',
  'p5_p95_span',
  'near_black_pct',
  'near_white_pct',
  'status',
  'error',
];

function sha256File(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function sharpenRecordId(source, cfg) {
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

function nearlyEqual(a, b, eps) {
  return Math.abs(Number(a) - Number(b)) <= (eps == null ? 1e-9 : eps);
}

function scoredPhotometric(scored) {
  return {
    rms_contrast: scored.rms_contrast == null ? null : Number(scored.rms_contrast),
    immerkaer_sigma: scored.immerkaer_sigma == null ? null : Number(scored.immerkaer_sigma),
    tenengrad: scored.tenengrad == null ? null : Number(scored.tenengrad),
    p5: scored.p5 == null ? null : Number(scored.p5),
    p95: scored.p95 == null ? null : Number(scored.p95),
    p5_p95_span: scored.p5_p95_span == null ? null : Number(scored.p5_p95_span),
    near_black_pct: scored.near_black_pct == null ? null : Number(scored.near_black_pct),
    near_white_pct: scored.near_white_pct == null ? null : Number(scored.near_white_pct),
  };
}

function deltaAgainst(baseline, scored) {
  if (!baseline || baseline.status !== 'ok') {
    return {
      delta_psnr_db: null,
      delta_ssim: null,
      delta_immerkaer_sigma: null,
      delta_tenengrad: null,
      delta_rms_contrast: null,
      delta_p5_p95_span: null,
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
    delta_immerkaer_sigma: sub(scored.immerkaer_sigma, baseline.immerkaer_sigma),
    delta_tenengrad: sub(scored.tenengrad, baseline.tenengrad),
    delta_rms_contrast: sub(scored.rms_contrast, baseline.rms_contrast),
    delta_p5_p95_span: sub(scored.p5_p95_span, baseline.p5_p95_span),
  };
}

function paramFields(record) {
  const p = record.resolved_params || {};
  return {
    radius: p.radius == null ? '' : p.radius,
    amount: p.amount == null ? '' : p.amount,
    threshold: p.threshold == null ? '' : p.threshold,
  };
}

function rowFromRecord(record) {
  const orig = record.original_metrics || emptyMetrics();
  const proc = record.processed_metrics || emptyMetrics();
  const params = paramFields(record);
  return {
    record_id: record.record_id || '',
    record_type: record.record_type || 'sharpen',
    source_image: record.source_image || '',
    reference_image: record.reference_image || '',
    degradation: record.degradation || '',
    config_id: record.config_id || '',
    ui_method: record.ui_method || '',
    ...params,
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
    tenengrad: record.tenengrad == null ? '' : fmtNum(record.tenengrad, 6),
    p5: record.p5 == null ? '' : record.p5,
    p95: record.p95 == null ? '' : record.p95,
    p5_p95_span: record.p5_p95_span == null ? '' : record.p5_p95_span,
    near_black_pct: record.near_black_pct == null ? '' : fmtNum(record.near_black_pct, 6),
    near_white_pct: record.near_white_pct == null ? '' : fmtNum(record.near_white_pct, 6),
    delta_psnr_db: record.delta_psnr_db == null ? '' : fmtNum(record.delta_psnr_db, 6),
    delta_ssim: record.delta_ssim == null ? '' : fmtNum(record.delta_ssim, 6),
    delta_immerkaer_sigma: record.delta_immerkaer_sigma == null ? '' : fmtNum(record.delta_immerkaer_sigma, 6),
    delta_tenengrad: record.delta_tenengrad == null ? '' : fmtNum(record.delta_tenengrad, 6),
    delta_rms_contrast: record.delta_rms_contrast == null ? '' : fmtNum(record.delta_rms_contrast, 6),
    delta_p5_p95_span: record.delta_p5_p95_span == null ? '' : fmtNum(record.delta_p5_p95_span, 6),
    mse_vs_degraded: record.mse_vs_degraded == null ? '' : fmtNum(record.mse_vs_degraded, 6),
    identical_to_degraded: record.identical_to_degraded ? 'true' : 'false',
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
    tenengrad: record.tenengrad == null ? '' : fmtNum(record.tenengrad, 6),
    p5: record.p5 == null ? '' : record.p5,
    p95: record.p95 == null ? '' : record.p95,
    p5_p95_span: record.p5_p95_span == null ? '' : record.p5_p95_span,
    near_black_pct: record.near_black_pct == null ? '' : fmtNum(record.near_black_pct, 6),
    near_white_pct: record.near_white_pct == null ? '' : fmtNum(record.near_white_pct, 6),
    status: record.status || '',
    error: record.error || '',
  };
}

function persist(results, evidence, baselines) {
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  fs.mkdirSync(BASELINES_DIR, { recursive: true });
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
    const improvedPsnr = chunk.filter((r) => parseNumber(r.delta_psnr_db) > 0).length;
    const worsePsnr = chunk.filter((r) => parseNumber(r.delta_psnr_db) < 0).length;
    const improvedSsim = chunk.filter((r) => parseNumber(r.delta_ssim) > 0).length;
    const worseSsim = chunk.filter((r) => parseNumber(r.delta_ssim) < 0).length;
    rows.push({
      scope,
      degradation: tag,
      config_id: cfg ? cfg.id : 'baseline',
      ui_method: cfg ? cfg.uiMethod : '',
      n_ok: chunk.length,
      n_failed: nFailed,
      n_psnr_improved: cfg ? improvedPsnr : '',
      n_psnr_worse: cfg ? worsePsnr : '',
      n_ssim_improved: cfg ? improvedSsim : '',
      n_ssim_worse: cfg ? worseSsim : '',
      ...metricBlock('psnr', chunk.map((r) => parseNumber(r.psnr_db))),
      ...metricBlock('ssim', chunk.map((r) => parseNumber(r.ssim))),
      ...metricBlock('immerkaer', chunk.map((r) => parseNumber(r.immerkaer_sigma))),
      ...metricBlock('tenengrad', chunk.map((r) => parseNumber(r.tenengrad))),
      ...metricBlock('rms', chunk.map((r) => parseNumber(r.rms_contrast))),
      ...metricBlock('p5_p95', chunk.map((r) => parseNumber(r.p5_p95_span))),
      ...metricBlock('delta_psnr', chunk.map((r) => parseNumber(r.delta_psnr_db))),
      ...metricBlock('delta_ssim', chunk.map((r) => parseNumber(r.delta_ssim))),
      ...metricBlock('delta_immerkaer', chunk.map((r) => parseNumber(r.delta_immerkaer_sigma))),
      ...metricBlock('delta_tenengrad', chunk.map((r) => parseNumber(r.delta_tenengrad))),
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
    'ui_method',
    'n_ok',
    'n_failed',
    'n_psnr_improved',
    'n_psnr_worse',
    'n_ssim_improved',
    'n_ssim_worse',
    'psnr_report',
    'psnr_mean',
    'psnr_std',
    'ssim_report',
    'ssim_mean',
    'ssim_std',
    'immerkaer_report',
    'immerkaer_mean',
    'immerkaer_std',
    'tenengrad_report',
    'tenengrad_mean',
    'tenengrad_std',
    'rms_report',
    'rms_mean',
    'rms_std',
    'p5_p95_report',
    'p5_p95_mean',
    'p5_p95_std',
    'delta_psnr_report',
    'delta_psnr_mean',
    'delta_psnr_std',
    'delta_ssim_report',
    'delta_ssim_mean',
    'delta_ssim_std',
    'delta_immerkaer_report',
    'delta_immerkaer_mean',
    'delta_immerkaer_std',
    'delta_tenengrad_report',
    'delta_tenengrad_mean',
    'delta_tenengrad_std',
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
    record_id: partial.record_id || sharpenRecordId(partial.source_image, { id: partial.config_id }),
    record_type: 'sharpen',
    source_image: partial.source_image || '',
    reference_image: partial.reference_image || '',
    degradation: partial.degradation || '',
    config_id: partial.config_id || '',
    ui_method: partial.ui_method || '',
    resolved_params: partial.resolved_params || null,
    original_metrics: partial.original_metrics || emptyMetrics(),
    processed_metrics: partial.processed_metrics || emptyMetrics(),
    psnr_db: null,
    ssim: null,
    rms_contrast: null,
    immerkaer_sigma: null,
    tenengrad: null,
    p5: null,
    p95: null,
    p5_p95_span: null,
    near_black_pct: null,
    near_white_pct: null,
    delta_psnr_db: null,
    delta_ssim: null,
    delta_immerkaer_sigma: null,
    delta_tenengrad: null,
    delta_rms_contrast: null,
    delta_p5_p95_span: null,
    mse_vs_degraded: null,
    identical_to_degraded: null,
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

async function setRange(page, id, value) {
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

async function setConfigSliders(page, cfg) {
  for (const [id, value] of Object.entries(cfg.sliders)) {
    await setRange(page, id, value);
  }
}

async function readUnsharpBundle(page) {
  return page.evaluate(() => {
    const selected = document.querySelector('.method.selected');
    const state = window.LumaTraceApp.getState();
    const method = state.selectedMethod;
    let params = {};
    if (method === 'unsharp-mask') params = window.LumaTraceApp.readUnsharpParams();
    const planned = window.LumaTrace.planUiEnhancementSteps(method, params, {});
    const laplacianBtn = document.querySelector('.method[data-method="laplacian"]');
    const unsharpBtn = document.querySelector('.method[data-method="unsharp-mask"]');
    const radius = document.getElementById('unsharp-radius');
    const amount = document.getElementById('unsharp-amount');
    const threshold = document.getElementById('unsharp-threshold');
    return {
      selectedMethodAttr: selected ? selected.getAttribute('data-method') : null,
      selectedMethod: method,
      params,
      planned,
      unsharpControlsVisible: state.unsharpControlsVisible,
      basicControlsVisible: state.basicControlsVisible,
      unsharpParams: state.unsharpParams,
      registeredMethods: state.registeredMethods,
      laplacianButtonPresent: !!laplacianBtn,
      unsharpButtonPresent: !!unsharpBtn,
      sliders: {
        radius: radius
          ? { min: radius.min, max: radius.max, step: radius.step, value: radius.value }
          : null,
        amount: amount
          ? { min: amount.min, max: amount.max, step: amount.step, value: amount.value }
          : null,
        threshold: threshold
          ? { min: threshold.min, max: threshold.max, step: threshold.step, value: threshold.value }
          : null,
      },
    };
  });
}

function paramsMatch(got, expected) {
  for (const key of Object.keys(expected)) {
    const eps = key === 'amount' ? 1e-6 : 1e-9;
    if (!nearlyEqual(got[key], expected[key], eps)) return false;
  }
  return true;
}

function buildSources(manifest) {
  const rows = (manifest.degradations || []).filter((row) => SELECTED_TAGS.includes(row.tag));
  rows.sort((a, b) => String(a.output_filename).localeCompare(String(b.output_filename), 'en'));
  let selected = rows;
  if (PILOT) {
    selected = rows.filter((row) => row.output_filename === PILOT_SOURCE);
    if (selected.length !== 1) {
      throw new Error(`pilot source missing from manifest: ${PILOT_SOURCE}`);
    }
  }
  return selected.map((row) => {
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
    path.join(E1_DIR, 'AUDIT.md'),
    path.join(E2_DIR, 'results.json'),
    path.join(E2_DIR, 'AUDIT.md'),
    path.join(E3_DIR, 'results.json'),
    path.join(E3_DIR, 'AUDIT.md'),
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

function copyBaselinePngs(sources) {
  fs.mkdirSync(BASELINES_DIR, { recursive: true });
  for (const src of sources) {
    const dest = path.join(BASELINES_DIR, src.source);
    if (!fs.existsSync(dest)) fs.copyFileSync(src.sourcePath, dest);
  }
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

async function captureReadinessUi(page) {
  await page.click('button.nav-btn[data-page="methods"]');
  const unsharpPresent = await page.$('.method[data-method="unsharp-mask"]');
  if (!unsharpPresent) throw new Error('Unsharp Mask button missing from production UI');
  await page.click('.method[data-method="unsharp-mask"]');
  const bundle = await readUnsharpBundle(page);
  const dump = {
    captured_at: new Date().toISOString(),
    registeredMethods: bundle.registeredMethods,
    laplacianButtonPresent: bundle.laplacianButtonPresent,
    unsharpButtonPresent: bundle.unsharpButtonPresent,
    unsharpControlsVisible: bundle.unsharpControlsVisible,
    sliders: bundle.sliders,
    laplacianRegistered: Array.isArray(bundle.registeredMethods)
      ? bundle.registeredMethods.includes('laplacian')
      : null,
    unsharpRegistered: Array.isArray(bundle.registeredMethods)
      ? bundle.registeredMethods.includes('unsharp-mask')
      : null,
  };
  writeJson(READINESS_UI_JSON, dump);
  if (dump.laplacianButtonPresent || dump.laplacianRegistered) {
    throw new Error('Laplacian unexpectedly present; stop for clarification');
  }
  if (!dump.unsharpRegistered || !dump.unsharpButtonPresent || !dump.unsharpControlsVisible) {
    throw new Error('Unsharp Mask not executable in the production UI');
  }
  return dump;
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
    ui_method: cfg.uiMethod,
    expected_params: cfg.expected,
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
  await page.click(`.method[data-method="${cfg.uiMethod}"]`);
  await setConfigSliders(page, cfg);

  const beforeApply = await readUnsharpBundle(page);
  evidence.beforeApply = beforeApply;

  if (beforeApply.selectedMethodAttr !== cfg.uiMethod || beforeApply.selectedMethod !== cfg.uiMethod) {
    throw Object.assign(
      new Error(`UI did not select ${cfg.uiMethod} (got ${beforeApply.selectedMethodAttr})`),
      { evidence }
    );
  }
  if (!beforeApply.unsharpControlsVisible || beforeApply.basicControlsVisible) {
    throw Object.assign(new Error(`${cfg.panel} not visible for ${cfg.uiMethod}`), { evidence });
  }
  if (!paramsMatch(beforeApply.params, cfg.expected)) {
    throw Object.assign(
      new Error(`UI params ${JSON.stringify(beforeApply.params)} != ${JSON.stringify(cfg.expected)}`),
      { evidence }
    );
  }
  const planned = beforeApply.planned && beforeApply.planned[0];
  if (!planned || planned.methodId !== cfg.uiMethod) {
    throw Object.assign(
      new Error(`planner did not map to ${cfg.uiMethod} (got ${planned && planned.methodId})`),
      { evidence }
    );
  }
  if (!paramsMatch(planned.params, cfg.expected)) {
    throw Object.assign(
      new Error(`planned params ${JSON.stringify(planned.params)} != ${JSON.stringify(cfg.expected)}`),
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
  const afterUi = await readUnsharpBundle(page);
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
    params: afterUi.params,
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
    plannedParams: planned.params,
    uiParams: afterUi.params,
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

  const vsDegraded = scoreAgainstReference(job.sourcePath, restoredPath);
  evidence.vs_degraded = vsDegraded;
  const identicalToDegraded =
    vsDegraded.ok && (vsDegraded.psnr_db_text === 'inf' || vsDegraded.mse === 0);
  if (identicalToDegraded) {
    throw Object.assign(new Error('restored PNG is identical to the degraded baseline'), {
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
  if (scored.width !== 1024 || scored.height !== 1024) {
    throw Object.assign(
      new Error(`exported size ${scored.width}x${scored.height}`),
      {
        evidence,
        processing_time_ms: wallMs,
        engine_duration_ms: afterApply.lastDurationMs,
        original_metrics: originalMetrics,
        processed_metrics: processedMetrics,
      }
    );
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
  evidence.recorded_params = planned.params;
  evidence.identical_to_degraded = false;

  return {
    record: {
      record_id: sharpenRecordId(job.source, cfg),
      record_type: 'sharpen',
      source_image: job.source,
      reference_image: job.reference,
      degradation: job.tag,
      config_id: cfg.id,
      ui_method: cfg.uiMethod,
      resolved_params: planned.params,
      original_metrics: originalMetrics,
      processed_metrics: processedMetrics,
      psnr_db: scored.psnr_db_text || scored.psnr_db,
      ssim: typeof scored.ssim === 'number' ? scored.ssim.toFixed(6) : scored.ssim,
      ...photo,
      ...deltas,
      mse_vs_degraded: vsDegraded.ok ? vsDegraded.mse : null,
      identical_to_degraded: false,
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
  if (CONFIGS.length !== 3) {
    throw new Error(`expected 3 Unsharp configs, got ${CONFIGS.length}`);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const sources = buildSources(manifest);
  const jobs = buildJobs(sources);
  const expectedRuns = sources.length * CONFIGS.length;
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  fs.mkdirSync(BASELINES_DIR, { recursive: true });

  if (!fs.existsSync(INTEGRITY_JSON)) {
    writeJson(INTEGRITY_JSON, snapshotIntegrity());
  }

  let results = loadJson(RESULTS_JSON, []);
  if (!Array.isArray(results)) results = [];
  let evidence = loadJson(EVIDENCE_JSON, []);
  if (!Array.isArray(evidence)) evidence = [];
  let baselines = loadJson(BASELINES_JSON, []);
  if (!Array.isArray(baselines)) baselines = [];

  console.log(
    `E4 sharpen ${PILOT ? 'pilot' : 'full'}: ${sources.length} image(s) × ${CONFIGS.length} configs = ${expectedRuns} run(s)`
  );
  console.log(`Tags: ${SELECTED_TAGS.join(', ')}`);
  console.log('Laplacian Sharpening: absent — Unsharp Mask only');
  CONFIGS.forEach((c) => console.log(`  ${c.id}: ${c.uiMethod} ${JSON.stringify(c.expected)}`));
  sources.forEach((s, i) => console.log(`  ${i + 1}. ${s.source} → ref ${s.reference}`));

  copyBaselinePngs(sources);
  console.log('Computing unprocessed baselines (not sharpen runs)…');
  baselines = computeBaselines(sources, baselines);
  persist(results, evidence, baselines);
  const baseOk = baselines.filter((b) => b.status === 'ok').length;
  const baseFail = baselines.filter((b) => b.status !== 'ok').length;
  console.log(`Baselines ok: ${baseOk}; failed: ${baseFail}`);
  if (baseFail) {
    throw new Error('baseline scoring failed; refusing to start sharpen runs');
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
      const key = sharpenRecordId(job.source, job.config);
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
          const uiDump = await captureReadinessUi(page);
          console.log(
            `UI methods: unsharp=${uiDump.unsharpRegistered} laplacian_btn=${uiDump.laplacianButtonPresent} laplacian_reg=${uiDump.laplacianRegistered}`
          );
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
            ui_method: job.config.uiMethod,
            resolved_params: job.config.expected,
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
          ui_method: job.config.uiMethod,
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
  console.log(`E4 sharpen ${PILOT ? 'pilot' : 'full'} summary`);
  console.log(`Sharpen runs ok: ${ok} / ${expectedRuns}`);
  console.log(`Sharpen runs failed: ${failed}`);
  console.log(`Baselines: ${baseOk} (not counted as sharpen runs)`);
  for (const s of summary.filter((row) => row.scope === 'config')) {
    console.log(
      `  ${s.config_id}: PSNR ${s.psnr_report}; SSIM ${s.ssim_report}; ΔPSNR ${s.delta_psnr_report}`
    );
  }
  console.log(`Results: ${RESULTS_CSV}`);
  console.log(`Summary: ${SUMMARY_CSV}`);
  console.log(`Exports: ${RESTORED_DIR}`);

  if (!PILOT) {
    const analysis = spawnSync(pythonCmd(), [path.join(__dirname, 'analyze_e4.py')], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'inherit',
    });
    if (analysis.status) {
      console.error(`analyze_e4.py exited ${analysis.status}`);
      process.exitCode = 1;
    }
  }

  if (failed > 0 || ok !== expectedRuns) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
