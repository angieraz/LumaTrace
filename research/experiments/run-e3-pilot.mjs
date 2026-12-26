/**
 * LumaTrace Chapter 4 — E3 pilot (Stage 1).
 *
 * Drives the real production UI in Chromium (Playwright). Applies Median Filter 3
 * to a few __noise_g15 images, reads Compare metrics, exports PNG, then scores
 * PSNR/SSIM against the pristine reference via the research toolkit.
 *
 * Does not call engine.runMethod from Node. Does not modify production code.
 */
import fs from 'fs';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'research', 'data');
const MANIFEST_PATH = path.join(ROOT, 'research', 'manifests', 'degrade_manifest.json');
const OUT_DIR = path.join(ROOT, 'research', 'experiments', 'E3', 'pilot');
const RESTORED_DIR = path.join(OUT_DIR, 'restored');
const RESULTS_JSON = path.join(OUT_DIR, 'results.json');
const RESULTS_CSV = path.join(OUT_DIR, 'results.csv');
const EVIDENCE_JSON = path.join(OUT_DIR, 'evidence.json');
const SCORE_PAIR = path.join(__dirname, 'score_pair.py');

const TAG = '__noise_g15';
const PILOT_LIMIT = 3;
const METHOD_ID = 'median-blur';
const KERNEL_SIZE = 3;
const APPLY_TIMEOUT_MS = 120000;
const METRICS_TIMEOUT_MS = 30000;

const CSV_FIELDS = [
  'source_image',
  'reference_image',
  'method',
  'kernel_size',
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

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(' ')} exited with ${code}`));
    });
  });
}

async function ensurePlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright');
  } catch {
    console.log('Installing playwright (chromium) for research E3 pilot…');
    await run('npm', ['install', '--no-save', 'playwright@1.49.1'], ROOT);
    await run(
      process.execPath,
      [path.join(ROOT, 'node_modules', 'playwright', 'cli.js'), 'install', 'chromium'],
      ROOT
    );
    return require(path.join(ROOT, 'node_modules', 'playwright'));
  }
}

function csvEscape(value) {
  const s = value == null ? '' : String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function writeJson(filePath, data) {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // ignore
  }
  fs.renameSync(tmp, filePath);
}

function writeCsv(filePath, rows) {
  const lines = [CSV_FIELDS.join(',')];
  for (const row of rows) {
    lines.push(CSV_FIELDS.map((key) => csvEscape(row[key])).join(','));
  }
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

function loadJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function emptyMetrics() {
  return {
    sharpness: '',
    noise: '',
    contrast: '',
    dynamicRange: '',
    clipping: '',
    resolution: '',
  };
}

function rowFromRecord(record) {
  const orig = record.original_metrics || emptyMetrics();
  const proc = record.processed_metrics || emptyMetrics();
  return {
    source_image: record.source_image || '',
    reference_image: record.reference_image || '',
    method: record.method || '',
    kernel_size: record.kernel_size == null ? '' : record.kernel_size,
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

function persist(results, evidence) {
  fs.mkdirSync(RESTORED_DIR, { recursive: true });
  writeJson(RESULTS_JSON, results);
  writeCsv(RESULTS_CSV, results.map(rowFromRecord));
  writeJson(EVIDENCE_JSON, evidence);
}

function pythonCmd() {
  return process.env.PYTHON || 'python';
}

function scoreAgainstReference(refPath, restoredPath) {
  const proc = spawnSync(
    pythonCmd(),
    [SCORE_PAIR, '--ref', refPath, '--restored', restoredPath],
    { encoding: 'utf8', cwd: ROOT }
  );
  const stdout = (proc.stdout || '').trim();
  const stderr = (proc.stderr || '').trim();
  if (!stdout) {
    return { ok: false, error: stderr || `score_pair.py exited ${proc.status}` };
  }
  try {
    return JSON.parse(stdout.split('\n').filter(Boolean).pop());
  } catch (err) {
    return { ok: false, error: `score_pair parse failed: ${err.message}; stdout=${stdout}` };
  }
}

function failedRecord(partial, error) {
  return {
    source_image: partial.source_image || '',
    reference_image: partial.reference_image || '',
    method: `${METHOD_ID} kernelSize=${KERNEL_SIZE}`,
    kernel_size: KERNEL_SIZE,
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

async function processOne(page, baseUrl, job) {
  const restoredPath = path.join(RESTORED_DIR, job.source);
  const evidence = {
    source_image: job.source,
    reference_image: job.reference,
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
  await page.click(`.method[data-method="${METHOD_ID}"]`);
  await page.$eval(
    '#median-kernel',
    (el, k) => {
      el.value = String(k);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    KERNEL_SIZE
  );

  const beforeApply = await page.evaluate(() => {
    const selected = document.querySelector('.method.selected');
    const planned = window.LumaTrace.planUiEnhancementSteps(
      'median-blur',
      window.LumaTraceApp.readMedianParams(),
      {}
    );
    return {
      state: window.LumaTraceApp.getState(),
      selectedMethodAttr: selected ? selected.getAttribute('data-method') : null,
      kernelLabel: (document.getElementById('median-kernel-val') || {}).textContent || '',
      planned,
    };
  });
  evidence.beforeApply = beforeApply;

  if (beforeApply.selectedMethodAttr !== METHOD_ID) {
    throw Object.assign(new Error(`UI did not select ${METHOD_ID}`), { evidence });
  }
  if (beforeApply.state.selectedMethod !== METHOD_ID) {
    throw Object.assign(new Error(`state.selectedMethod=${beforeApply.state.selectedMethod}`), {
      evidence,
    });
  }
  if (Number(beforeApply.state.medianParams.kernelSize) !== KERNEL_SIZE) {
    throw Object.assign(
      new Error(`kernelSize=${beforeApply.state.medianParams.kernelSize}, expected ${KERNEL_SIZE}`),
      { evidence }
    );
  }
  const plannedStep = beforeApply.planned && beforeApply.planned[0];
  if (!plannedStep || plannedStep.methodId !== METHOD_ID || Number(plannedStep.params.kernelSize) !== KERNEL_SIZE) {
    throw Object.assign(new Error(`planner did not request ${METHOD_ID} kernel ${KERNEL_SIZE}`), {
      evidence,
    });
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
  evidence.afterApply = {
    selectedMethod: afterApply.selectedMethod,
    medianParams: afterApply.medianParams,
    lastResultOk: afterApply.lastResultOk,
    hasProcessed: afterApply.hasProcessed,
    processedWidth: afterApply.processedWidth,
    processedHeight: afterApply.processedHeight,
    lastDurationMs: afterApply.lastDurationMs,
    toastText: afterApply.toastText,
    exportStatus: afterApply.exportStatus,
    statusMode: afterApply.statusMode,
    statusText: afterApply.statusText,
    wallMs,
  };

  if (afterApply.statusMode === 'error' || afterApply.lastResultOk !== true || !afterApply.hasProcessed) {
    throw Object.assign(
      new Error(afterApply.toastText || afterApply.statusText || 'processing failed'),
      { evidence, processing_time_ms: wallMs, engine_duration_ms: afterApply.lastDurationMs }
    );
  }
  if (afterApply.selectedMethod !== METHOD_ID) {
    throw Object.assign(
      new Error(`after apply, selectedMethod=${afterApply.selectedMethod}`),
      { evidence, processing_time_ms: wallMs, engine_duration_ms: afterApply.lastDurationMs }
    );
  }
  if (Number(afterApply.medianParams.kernelSize) !== KERNEL_SIZE) {
    throw Object.assign(
      new Error(`after apply, kernelSize=${afterApply.medianParams.kernelSize}`),
      { evidence, processing_time_ms: wallMs, engine_duration_ms: afterApply.lastDurationMs }
    );
  }
  const methodConfirmed =
    afterApply.selectedMethod === METHOD_ID &&
    Number(afterApply.medianParams.kernelSize) === KERNEL_SIZE &&
    afterApply.lastResultOk === true &&
    beforeApply.planned &&
    beforeApply.planned[0] &&
    beforeApply.planned[0].methodId === METHOD_ID &&
    Number(beforeApply.planned[0].params.kernelSize) === KERNEL_SIZE;
  if (!methodConfirmed) {
    throw Object.assign(
      new Error(
        `production method not confirmed (selected=${afterApply.selectedMethod}, kernel=${afterApply.medianParams.kernelSize}, ok=${afterApply.lastResultOk})`
      ),
      { evidence, processing_time_ms: wallMs, engine_duration_ms: afterApply.lastDurationMs }
    );
  }
  evidence.methodConfirmation = {
    selectedMethod: afterApply.selectedMethod,
    kernelSize: afterApply.medianParams.kernelSize,
    plannedMethodId: beforeApply.planned[0].methodId,
    plannedKernel: beforeApply.planned[0].params.kernelSize,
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
    throw Object.assign(
      new Error(qm.qualityStatusText || 'quality metrics not ready'),
      {
        evidence,
        processing_time_ms: wallMs,
        engine_duration_ms: afterApply.lastDurationMs,
      }
    );
  }

  const originalMetrics = {
    sharpness: (qm.qualityRows.sharpness && qm.qualityRows.sharpness.original) || '',
    noise: (qm.qualityRows.noise && qm.qualityRows.noise.original) || '',
    contrast: (qm.qualityRows.contrast && qm.qualityRows.contrast.original) || '',
    dynamicRange: (qm.qualityRows.dynamicRange && qm.qualityRows.dynamicRange.original) || '',
    clipping: (qm.qualityRows.clipping && qm.qualityRows.clipping.original) || '',
    resolution: (qm.qualityRows.resolution && qm.qualityRows.resolution.original) || '',
  };
  const processedMetrics = {
    sharpness: (qm.qualityRows.sharpness && qm.qualityRows.sharpness.enhanced) || '',
    noise: (qm.qualityRows.noise && qm.qualityRows.noise.enhanced) || '',
    contrast: (qm.qualityRows.contrast && qm.qualityRows.contrast.enhanced) || '',
    dynamicRange: (qm.qualityRows.dynamicRange && qm.qualityRows.dynamicRange.enhanced) || '',
    clipping: (qm.qualityRows.clipping && qm.qualityRows.clipping.enhanced) || '',
    resolution: (qm.qualityRows.resolution && qm.qualityRows.resolution.enhanced) || '',
  };

  await page.click('button.nav-btn[data-page="export"]');
  await page.selectOption('#export-format', 'image/png');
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
  evidence.verified_method = METHOD_ID;
  evidence.verified_kernel_size = KERNEL_SIZE;
  evidence.scored_against = job.reference;
  evidence.not_scored_against = job.source;

  return {
    record: {
      source_image: job.source,
      reference_image: job.reference,
      method: `${METHOD_ID} kernelSize=${KERNEL_SIZE}`,
      kernel_size: KERNEL_SIZE,
      original_metrics: originalMetrics,
      processed_metrics: processedMetrics,
      psnr_db: scored.psnr_db_text || scored.psnr_db,
      ssim: typeof scored.ssim === 'number' ? scored.ssim.toFixed(6) : scored.ssim,
      processing_time_ms: wallMs,
      engine_duration_ms: afterApply.lastDurationMs,
      status: 'ok',
      error: '',
    },
    evidence,
  };
}

function buildJobs(manifest) {
  const byOut = new Map();
  for (const row of manifest.degradations || []) {
    if (row.tag === 'noise_g15' || (row.output_filename && row.output_filename.includes(TAG))) {
      byOut.set(row.output_filename, row);
    }
  }
  const names = [...byOut.keys()].sort((a, b) => a.localeCompare(b, 'en'));
  return names.slice(0, PILOT_LIMIT).map((name) => {
    const row = byOut.get(name);
    const reference = row.reference_filename;
    const sourcePath = path.join(DATA_DIR, name);
    const referencePath = path.join(DATA_DIR, reference);
    if (!fs.existsSync(sourcePath)) throw new Error(`missing source ${sourcePath}`);
    if (!fs.existsSync(referencePath)) throw new Error(`missing reference ${referencePath}`);
    if (name === reference) throw new Error(`source equals reference for ${name}`);
    return {
      source: name,
      stem: path.basename(name, '.png'),
      reference,
      sourcePath,
      referencePath,
      tag: row.tag,
      params: row.parameters,
    };
  });
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const jobs = buildJobs(manifest);
  fs.mkdirSync(RESTORED_DIR, { recursive: true });

  let results = loadJson(RESULTS_JSON, []);
  if (!Array.isArray(results)) results = [];
  let evidence = loadJson(EVIDENCE_JSON, []);
  if (!Array.isArray(evidence)) evidence = [];

  console.log(`E3 pilot: ${jobs.length} image(s), method=${METHOD_ID} kernelSize=${KERNEL_SIZE}`);
  jobs.forEach((j, i) => console.log(`  ${i + 1}. ${j.source} → ref ${j.reference}`));

  const { createDevServer } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'dev-server.mjs')).href);
  const server = createDevServer({ rootDir: ROOT });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log('dev server', baseUrl);

  const playwright = await ensurePlaywright();
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  try {
    for (const job of jobs) {
      const existing = results.find((r) => r.source_image === job.source && r.status === 'ok');
      const restoredPath = path.join(RESTORED_DIR, job.source);
      if (existing && fs.existsSync(restoredPath)) {
        console.log(`[RESUME] skip ${job.source} (already ok)`);
        continue;
      }
      if (existing && !fs.existsSync(restoredPath)) {
        results = results.filter((r) => !(r.source_image === job.source && r.status === 'ok'));
      }

      console.log(`[RUN] ${job.source}`);
      try {
        const { record, evidence: ev } = await processOne(page, baseUrl, job);
        results = results.filter((r) => r.source_image !== job.source);
        results.push(record);
        evidence = evidence.filter((e) => e.source_image !== job.source);
        evidence.push({ ...ev, pageErrors: pageErrors.slice() });
        persist(results, evidence);
        console.log(
          `[OK] ${job.source} PSNR=${record.psnr_db} SSIM=${record.ssim} wall=${record.processing_time_ms}ms engine=${record.engine_duration_ms}ms`
        );
      } catch (err) {
        const extra = err && err.evidence ? err.evidence : {};
        const record = failedRecord(
          {
            source_image: job.source,
            reference_image: job.reference,
            processing_time_ms: extra.processing_time_ms,
            engine_duration_ms: extra.engine_duration_ms,
            original_metrics: extra.original_metrics,
            processed_metrics: extra.processed_metrics,
          },
          err && err.message ? err.message : String(err)
        );
        results = results.filter((r) => r.source_image !== job.source);
        results.push(record);
        evidence = evidence.filter((e) => e.source_image !== job.source);
        evidence.push({
          source_image: job.source,
          reference_image: job.reference,
          error: record.error,
          pageErrors: pageErrors.slice(),
          ...extra,
        });
        persist(results, evidence);
        console.error(`[FAIL] ${job.source} — ${record.error}`);
      }
      pageErrors.length = 0;
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }

  const ok = results.filter((r) => r.status === 'ok').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log('');
  console.log('E3 pilot summary');
  console.log(`Processed ok: ${ok}`);
  console.log(`Failed: ${failed}`);
  console.log(`Results: ${RESULTS_CSV}`);
  console.log(`JSON: ${RESULTS_JSON}`);
  console.log(`Exports: ${RESTORED_DIR}`);

  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
