/**
 * Browser smoke test for LumaTrace Stage 1.
 * Starts a static server and drives Chromium via Playwright.
 */
import http from 'http';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { spawn } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const PORT = 4177;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};

const FORBIDDEN_QUALITY_CLAIM =
  /якість покращ|стало кращ|об[''']єктивно|успішно віднов|оцінка якості:\s*\d/i;

function assertEnhancementAnalysis(state, extra) {
  const text = ((state && state.qualityAnalysisText) || '') + ' ' + ((state && state.qualityAnalysisSummary) || '');
  if (!state || !state.qualityAnalysisOk) {
    throw new Error('Enhancement analysis missing after successful enhancement');
  }
  if (state.qualityAnalysisEmptyVisible) {
    throw new Error('Analysis empty placeholder must be hidden after a successful result');
  }
  if (!state.qualityAnalysisSummary || !/не універсальна оцінка якості/.test(state.qualityAnalysisSummary)) {
    throw new Error('Analysis summary missing the no-universal-score disclaimer: ' + state.qualityAnalysisSummary);
  }
  if (FORBIDDEN_QUALITY_CLAIM.test(text)) {
    throw new Error('Analysis claimed objective quality: ' + text);
  }
  if (typeof extra === 'function') extra(state, text);
}

function createStaticServer() {
  return http.createServer((req, res) => {
    try {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      let filePath = path.join(root, urlPath === '/' ? 'index.html' : urlPath);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
      if (!filePath.startsWith(root) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      res.writeHead(500);
      res.end(String(err));
    }
  });
}

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : c >>> 1;
  }
  return ~c >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function buildSolidPng(width, height, rgb) {
  const row = Buffer.alloc(1 + width * 3);
  row[0] = 0;
  for (let x = 0; x < width; x++) {
    row[1 + x * 3] = rgb[0];
    row[2 + x * 3] = rgb[1];
    row[3 + x * 3] = rgb[2];
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => Buffer.from(row)));
  const compressed = zlib.deflateSync(raw);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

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
    console.log('Installing playwright (chromium) for browser smoke test…');
    await run('npm', ['install', '--no-save', 'playwright@1.49.1'], root);
    await run(
      process.execPath,
      [path.join(root, 'node_modules', 'playwright', 'cli.js'), 'install', 'chromium'],
      root
    );
    return require(path.join(root, 'node_modules', 'playwright'));
  }
}

async function main() {
  const server = createStaticServer();
  await new Promise((resolve) => server.listen(PORT, resolve));
  console.log(`Smoke server on http://localhost:${PORT}/frontend/`);

  const fixturePath = path.join(__dirname, 'fixtures', 'sample.png');
  fs.mkdirSync(path.dirname(fixturePath), { recursive: true });
  fs.writeFileSync(fixturePath, buildSolidPng(64, 64, [64, 112, 96]));

  let browser;
  try {
    const playwright = await ensurePlaywright();
    browser = await playwright.chromium.launch({ headless: true });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));

    await page.goto(`http://localhost:${PORT}/frontend/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.LumaTrace && window.LumaTraceApp);

    const title = await page.title();
    if (!title.includes('LumaTrace')) throw new Error('Title missing LumaTrace branding');
    console.log('  ✓ application launch');

    await page.setInputFiles('#file-input', {
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hello'),
    });
    await page.waitForTimeout(400);
    let appState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (appState.hasOriginal) throw new Error('Invalid file should be rejected');
    console.log('  ✓ reject unsupported file');

    await page.setInputFiles('#file-input', fixturePath);
    await page.waitForFunction(() => window.LumaTraceApp.getState().hasOriginal);
    await page.waitForFunction(() => document.getElementById('m-bright').textContent !== '—');
    appState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!appState.lastMetrics) throw new Error('Analysis metrics missing after upload');
    if (appState.width !== 64 || appState.height !== 64) {
      throw new Error(`Unexpected image dimensions ${appState.width}x${appState.height}`);
    }
    console.log('  ✓ upload via file picker + analysis');

    await page.click('#clear-btn');
    await page.waitForFunction(() => !window.LumaTraceApp.getState().hasOriginal);
    await page.setInputFiles('#file-input', fixturePath);
    await page.waitForFunction(() => window.LumaTraceApp.getState().hasOriginal);
    console.log('  ✓ clear and upload another image');

    await page.click('#clear-btn');
    await page.waitForFunction(() => !window.LumaTraceApp.getState().hasOriginal);
    const pngBuffer = fs.readFileSync(fixturePath);
    await page.evaluate(async (b64) => {
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const file = new File([bytes], 'dragged.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const dropzone = document.getElementById('dropzone');
      dropzone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, pngBuffer.toString('base64'));
    await page.waitForFunction(() => window.LumaTraceApp.getState().hasOriginal);
    console.log('  ✓ upload via drag-and-drop');

    await page.click('#analyze-btn');
    await page.waitForTimeout(200);
    console.log('  ✓ manual analyze');

    await page.click('button.nav-btn[data-page="methods"]');
    await page.waitForSelector('#page-methods.active');

    for (const method of ['brightness', 'contrast', 'saturation', 'sharp', 'balanced', 'clahe', 'auto']) {
      await page.click(`.method[data-method="${method}"]`);
    }
    const claheVisible = await page.evaluate(() => {
      const btn = document.querySelector('.method[data-method="clahe"]');
      const state = window.LumaTraceApp.getState();
      return {
        hasButton: !!btn,
        label: btn ? btn.textContent : '',
        selected: state.selectedMethod,
        basicVisible: state.basicControlsVisible,
        claheVisible: state.claheControlsVisible,
        defaults: state.claheParams,
      };
    });
    if (!claheVisible.hasButton || !/CLAHE/.test(claheVisible.label)) {
      throw new Error('CLAHE method is not visible in method selection');
    }
    await page.click('.method[data-method="clahe"]');
    appState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!appState.claheControlsVisible || appState.basicControlsVisible) {
      throw new Error('CLAHE selection did not swap control panels');
    }
    if (appState.claheParams.clipLimit !== 2 || appState.claheParams.tileGridSize !== 8) {
      throw new Error('CLAHE defaults mismatch');
    }
    await page.click('.method[data-method="brightness"]');
    appState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!appState.basicControlsVisible || appState.claheControlsVisible) {
      throw new Error('Switching away from CLAHE did not restore basic controls');
    }
    await page.$eval('#brightness', (el) => {
      el.value = '12';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.$eval('#contrast', (el) => {
      el.value = '18';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.$eval('#saturation', (el) => {
      el.value = '10';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.$eval('#sharpness', (el) => {
      el.value = '35';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    console.log('  ✓ method selection + slider changes');

    await page.click('.method[data-method="sharp"]');
    await page.click('#apply-method');
    await page.waitForFunction(() => window.LumaTraceApp.getState().hasProcessed, null, {
      timeout: 15000,
    });
    appState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (appState.processedWidth !== 64 || appState.processedHeight !== 64) {
      throw new Error('Processed image dimensions mismatch');
    }
    console.log('  ✓ enhancement with sharpness (border-safe path)');

    await page.click('button.nav-btn[data-page="compare"]');
    await page.waitForFunction(
      () => window.LumaTraceApp.getState().qualityMetricsStatus === 'ready',
      null,
      { timeout: 15000 }
    );
    let qmState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!qmState.qualityRows || !qmState.qualityRows.resolution) {
      throw new Error('Quality metrics rows missing after enhancement');
    }
    if (
      qmState.qualityRows.sharpness.original === '—' ||
      qmState.qualityRows.sharpness.enhanced === '—' ||
      !/64/.test(qmState.qualityRows.resolution.original) ||
      !/64/.test(qmState.qualityRows.resolution.enhanced)
    ) {
      throw new Error('Quality metrics not filled after successful enhancement: ' + JSON.stringify(qmState.qualityRows));
    }
    if (qmState.qualityLooksLikeX4) throw new Error('Same-size sharp result must not be flagged as ×4');
    if (qmState.qualitySharpnessComparable === 'no') {
      throw new Error('Same-size sharpness should be comparable');
    }
    const qmAfterSharpJob = qmState.qualityMetricsJob;
    assertEnhancementAnalysis(qmState);
    const analysisHeading = await page.$eval('#enhancement-analysis h3', (el) => el.textContent.trim());
    if (analysisHeading !== 'Автоматичний аналіз результату') {
      throw new Error('Analysis heading mismatch: ' + analysisHeading);
    }
    console.log('  ✓ quality metrics displayed after successful enhancement');
    console.log('  ✓ automatic enhancement analysis shown after successful enhancement');

    await page.click('button.nav-btn[data-page="methods"]');

    // CLAHE path: params, OpenCV init, processing, comparison, export
    await page.click('.method[data-method="clahe"]');
    await page.$eval('#clip-limit', (el) => {
      el.value = '3.5';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.$eval('#tile-grid-size', (el) => {
      el.value = '4';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const planned = await page.evaluate(() => {
      const params = window.LumaTraceApp.readClaheParams();
      const steps = window.LumaTrace.planUiEnhancementSteps('clahe', params, {});
      return { params, steps };
    });
    if (planned.params.clipLimit !== 3.5 || planned.params.tileGridSize !== 4) {
      throw new Error('CLAHE UI params not read correctly');
    }
    if (
      planned.steps[0].methodId !== 'clahe' ||
      planned.steps[0].params.clipLimit !== 3.5 ||
      planned.steps[0].params.tileGridSize !== 4
    ) {
      throw new Error('CLAHE params not passed to engine planner');
    }

    const beforeApplyGen = await page.evaluate(() => window.LumaTraceApp.getState().processGeneration);
    await page.click('#apply-method');
    await page.waitForFunction(
      () =>
        window.LumaTraceApp.getState().processing ||
        window.LumaTraceApp.getState().hasProcessed,
      null,
      { timeout: 5000 }
    );
    // Duplicate request while busy should be rejected without starting a second job
    const dup = await page.evaluate(async () => {
      const before = window.LumaTraceApp.getState();
      if (!before.processing) return { skipped: true };
      await window.LumaTraceApp.applyFilter('clahe');
      const after = window.LumaTraceApp.getState();
      return {
        skipped: false,
        sameGeneration: after.processGeneration === before.processGeneration,
        stillProcessing: after.processing,
      };
    });
    if (!dup.skipped && !dup.sameGeneration) {
      throw new Error('Duplicate CLAHE apply should not bump generation while busy');
    }

    await page.waitForFunction(
      () =>
        window.LumaTraceApp.getState().hasProcessed &&
        !window.LumaTraceApp.getState().processing &&
        window.LumaTraceApp.getState().lastResultOk === true,
      null,
      { timeout: 60000 }
    );
    appState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (appState.processedWidth !== 64 || appState.processedHeight !== 64) {
      throw new Error('CLAHE processed dimensions mismatch');
    }
    if (appState.processGeneration <= beforeApplyGen) {
      throw new Error('CLAHE apply did not advance process generation');
    }
    await page.waitForFunction(
      () => window.LumaTraceApp.getState().qualityMetricsStatus === 'ready',
      null,
      { timeout: 15000 }
    );
    const qmAfterClahe = await page.evaluate(() => window.LumaTraceApp.getState());
    if (qmAfterClahe.qualityMetricsJob <= qmAfterSharpJob) {
      throw new Error('Quality metrics must recompute after applying another method');
    }
    if (qmAfterClahe.qualityRows.resolution.original === '—') {
      throw new Error('Quality metrics cleared after CLAHE apply');
    }
    console.log('  ✓ quality metrics updated when another method is applied');
    const opencvReady = await page.evaluate(() => window.LumaTrace.getOpenCvState().ready);
    if (!opencvReady) throw new Error('OpenCV should be ready after CLAHE');
    console.log('  ✓ CLAHE processing with OpenCV init + duplicate guard');

    // Clear during pending processing must discard stale result
    await page.evaluate(() => {
      window.__pendingCleared = false;
      window.__releaseOpenCv = null;
      const originalEnsure = window.LumaTrace.ensureOpenCv;
      window.LumaTrace.ensureOpenCv = function () {
        return new Promise((resolve, reject) => {
          window.__releaseOpenCv = async () => {
            try {
              resolve(await originalEnsure());
            } catch (err) {
              reject(err);
            }
          };
        });
      };
      window.__restoreEnsure = () => {
        window.LumaTrace.ensureOpenCv = originalEnsure;
      };
    });
    await page.setInputFiles('#file-input', fixturePath);
    await page.waitForFunction(() => window.LumaTraceApp.getState().hasOriginal);
    await page.click('.method[data-method="clahe"]');
    await page.evaluate(() => {
      window.LumaTraceApp.applyFilter('clahe');
    });
    await page.waitForFunction(
      () => window.LumaTraceApp.getState().processing === true,
      null,
      { timeout: 5000 }
    );
    await page.evaluate(() => {
      window.LumaTraceApp.clearImage();
      window.__pendingCleared = true;
    });
    await page.evaluate(async () => {
      if (typeof window.__releaseOpenCv === 'function') {
        await window.__releaseOpenCv();
      }
    });
    await page.waitForTimeout(400);
    appState = await page.evaluate(() => window.LumaTraceApp.getState());
    await page.evaluate(() => window.__restoreEnsure && window.__restoreEnsure());
    if (appState.hasOriginal || appState.hasProcessed || appState.processing) {
      throw new Error('Clear during CLAHE pending should discard image and stale result');
    }
    if (
      appState.qualityMetricsStatus !== 'idle' ||
      (appState.qualityRows && appState.qualityRows.sharpness.original !== '—')
    ) {
      throw new Error('Clearing the image must reset quality metrics');
    }
    console.log('  ✓ clear during pending CLAHE discards stale result');
    console.log('  ✓ quality metrics cleared when the image is cleared');

    // Re-upload and run CLAHE again for compare/export continuity
    await page.setInputFiles('#file-input', fixturePath);
    await page.waitForFunction(() => window.LumaTraceApp.getState().hasOriginal);
    await page.click('.method[data-method="clahe"]');
    await page.click('#apply-method');
    await page.waitForFunction(
      () =>
        window.LumaTraceApp.getState().hasProcessed &&
        !window.LumaTraceApp.getState().processing,
      null,
      { timeout: 60000 }
    );

    await page.click('button.nav-btn[data-page="compare"]');
    await page.waitForSelector('#page-compare.active');
    await page.$eval('#compare-range', (el) => {
      el.value = '30';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('#side-mode');
    await page.waitForSelector('#side-view:not(.hidden)');
    await page.click('#split-mode');
    await page.waitForSelector('#split-view:not(.hidden)');
    const compareSrcs = await page.evaluate(() => ({
      splitOrig: document.getElementById('split-original').getAttribute('src'),
      splitEnh: document.getElementById('split-enhanced').getAttribute('src'),
      sideOrig: document.getElementById('side-original').getAttribute('src'),
      sideEnh: document.getElementById('side-enhanced').getAttribute('src'),
    }));
    if (!compareSrcs.splitOrig || !compareSrcs.splitEnh || !compareSrcs.sideOrig || !compareSrcs.sideEnh) {
      throw new Error('Compare views missing original/enhanced sources after CLAHE');
    }
    console.log('  ✓ comparison modes');

    await page.click('button.nav-btn[data-page="export"]');
    const exportName = await page.$eval('#export-name', (el) => el.value);
    if (/aeroenhance/i.test(exportName)) {
      throw new Error('Export name still contains AeroEnhance branding');
    }

    for (const [mime, ext] of [
      ['image/png', 'png'],
      ['image/jpeg', 'jpg'],
      ['image/webp', 'webp'],
    ]) {
      const result = await page.evaluate(async ({ mime, ext }) => {
        const canvas = window.LumaTraceApp.getProcessedCanvas();
        if (!canvas) return { ok: false, reason: 'no processed canvas' };
        document.getElementById('export-format').value = mime;
        document.getElementById('export-format').dispatchEvent(new Event('change', { bubbles: true }));
        const quality = Number(document.getElementById('quality').value) / 100;
        const { blob, filename } = await window.LumaTrace.exportProcessedImage(canvas, {
          mime,
          quality,
          filename: document.getElementById('export-name').value,
        });
        return {
          ok: !!blob && blob.size > 0,
          size: blob.size,
          type: blob.type,
          filename,
          expectedExt: ext,
        };
      }, { mime, ext });

      if (!result.ok) throw new Error(`Export failed for ${mime}`);
      if (!result.filename.endsWith('.' + ext)) {
        throw new Error(`Unexpected export filename ${result.filename}`);
      }
      console.log(`  ✓ export ${mime} -> ${result.filename} (${result.size} bytes)`);
    }

    // --- AI Upscale ×4 UI (Stage 4.2F) ---
    await page.click('button.nav-btn[data-page="upload"]');
    await page.evaluate(() => window.LumaTraceApp.clearImage());
    await page.waitForFunction(() => !window.LumaTraceApp.getState().hasOriginal);
    await page.setInputFiles('#file-input', fixturePath);
    await page.waitForFunction(() => window.LumaTraceApp.getState().hasOriginal);
    const qmAfterReload = await page.evaluate(() => window.LumaTraceApp.getState());
    if (
      qmAfterReload.qualityMetricsStatus !== 'idle' ||
      qmAfterReload.qualityRows.sharpness.original !== '—' ||
      !qmAfterReload.qualityAnalysisEmptyVisible ||
      qmAfterReload.qualityAnalysisText.trim() !== '' ||
      qmAfterReload.qualityAnalysisOk
    ) {
      throw new Error('Loading a new source image must reset quality metrics until a method is applied');
    }
    console.log('  ✓ quality metrics reset when a new source image is loaded');
    await page.click('button.nav-btn[data-page="methods"]');
    await page.click('.method[data-method="ai-upscale-x4"]');
    let aiState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (aiState.selectedMethod !== 'ai-upscale-x4' || !aiState.aiUpscaleControlsVisible || aiState.basicControlsVisible) {
      throw new Error('AI Upscale selection did not show its control panel');
    }
    if (!/64\s*×\s*64/.test(aiState.aiSizeText) || !/256\s*×\s*256/.test(aiState.aiSizeText)) {
      throw new Error('AI Upscale size preview missing expected 64→256 text: ' + aiState.aiSizeText);
    }
    const oversize = await page.evaluate(() => window.LumaTraceApp.assessAiUpscaleInput(2049, 100));
    if (oversize.ok || oversize.code !== 'INPUT_TOO_LARGE') {
      throw new Error('AI Upscale size gate failed for oversize input');
    }
    const tooManyPixels = await page.evaluate(() => window.LumaTraceApp.assessAiUpscaleInput(2000, 2000));
    if (tooManyPixels.ok || tooManyPixels.code !== 'INPUT_TOO_LARGE') {
      throw new Error('AI Upscale size gate failed for >1 MP input');
    }
    console.log('  ✓ AI Upscale method card, size preview and hard limits');

    await page.click('#apply-method');
    await page.waitForFunction(() => {
      const s = window.LumaTraceApp.getState();
      return s.hasProcessed && s.processedWidth === 256 && s.processedHeight === 256 && !s.processing;
    }, null, { timeout: 120000 });
    aiState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (aiState.processedWidth !== 256 || aiState.processedHeight !== 256) {
      throw new Error(`AI Upscale output ${aiState.processedWidth}x${aiState.processedHeight}, expected 256x256`);
    }
    const compareAfterAi = await page.evaluate(() => ({
      splitEnh: document.getElementById('split-enhanced').getAttribute('src'),
      exportStatus: document.getElementById('export-status').textContent,
    }));
    if (!compareAfterAi.splitEnh) throw new Error('Compare was not updated after AI Upscale');
    if (!/256/.test(compareAfterAi.exportStatus)) throw new Error('Export status missing ×4 size');
    const aiPng = await page.evaluate(async () => {
      const canvas = window.LumaTraceApp.getProcessedCanvas();
      const { blob } = await window.LumaTrace.exportProcessedImage(canvas, {
        mime: 'image/png',
        filename: 'ai-upscale',
      });
      return { size: blob.size, w: canvas.width, h: canvas.height };
    });
    if (!(aiPng.size > 0) || aiPng.w !== 256 || aiPng.h !== 256) {
      throw new Error('AI Upscale PNG export failed');
    }
    await page.waitForFunction(
      () => window.LumaTraceApp.getState().qualityMetricsStatus === 'ready',
      null,
      { timeout: 20000 }
    );
    const qmUpscale = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!qmUpscale.qualityLooksLikeX4) throw new Error('AI Upscale ×4 must set looksLikeUpscaleX4 on quality metrics');
    if (qmUpscale.qualitySharpnessComparable !== 'no' || qmUpscale.qualityNoiseComparable !== 'no') {
      throw new Error('AI Upscale sharpness/noise must be marked not comparable');
    }
    if (qmUpscale.qualityClippingComparable !== 'yes') {
      throw new Error('AI Upscale clipping must remain comparable');
    }
    if (!/непорівнянно/.test(qmUpscale.qualityRows.sharpness.change)) {
      throw new Error('AI Upscale sharpness change should say непорівнянно: ' + qmUpscale.qualityRows.sharpness.change);
    }
    if (!/×4/.test(qmUpscale.qualityRows.resolution.change) && !/×4/.test(qmUpscale.qualityBanner)) {
      throw new Error('AI Upscale resolution change/banner missing ×4');
    }
    if (!qmUpscale.qualityBannerVisible) throw new Error('AI Upscale should show a comparability banner');
    if (!/256/.test(qmUpscale.qualityRows.resolution.enhanced) || !/64/.test(qmUpscale.qualityRows.resolution.original)) {
      throw new Error('AI Upscale metrics must show 64→256 dimensions');
    }
    assertEnhancementAnalysis(qmUpscale, (_state, text) => {
      if (!/4 рази|×4/.test(text)) {
        throw new Error('×4 analysis must mention the resolution increase: ' + text);
      }
      if (!/непорівнян/.test(text)) {
        throw new Error('×4 analysis must mark sharpness/noise incomparable: ' + text);
      }
      if (!/відсікання можна зіставити/i.test(text)) {
        throw new Error('×4 analysis must still allow clipping comparison: ' + text);
      }
    });
    console.log('  ✓ AI Upscale ×4 apply, Compare and PNG export');
    console.log('  ✓ quality metrics mark sharpness/noise not comparable after ×4');
    console.log('  ✓ automatic analysis explains ×4 without treating sharpness/noise as like-for-like');

    // Cancel between tiles on a multi-tile image, then retry successfully.
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 384;
      c.height = 128;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#355';
      ctx.fillRect(0, 0, 384, 128);
      ctx.fillStyle = '#efa';
      ctx.fillRect(40, 20, 120, 80);
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      window.LumaTraceApp.loadFile(new File([blob], 'ai-wide.png', { type: 'image/png' }));
    });
    await page.waitForFunction(() => {
      const s = window.LumaTraceApp.getState();
      return s.hasOriginal && s.width === 384 && s.height === 128 && !s.processing;
    });
    await page.click('.method[data-method="ai-upscale-x4"]');
    await page.evaluate(() => {
      window.LumaTraceApp.applyFilter('ai-upscale-x4');
    });
    await page.waitForFunction(() => window.LumaTraceApp.getState().processing && window.LumaTraceApp.getState().aiAbortActive, null, {
      timeout: 60000,
    });
    await page.waitForFunction(() => /фрагмент/.test(window.LumaTraceApp.getState().aiProgressText), null, {
      timeout: 120000,
    });
    const cancelled = await page.evaluate(() => window.LumaTraceApp.cancelAiUpscale());
    if (!cancelled) throw new Error('cancelAiUpscale returned false while processing');
    await page.waitForFunction(() => !window.LumaTraceApp.getState().processing, null, { timeout: 120000 });
    aiState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (aiState.hasProcessed && aiState.processedWidth === 1536) {
      throw new Error('Cancelled AI Upscale must not publish a full ×4 result');
    }
    await page.click('#apply-method');
    await page.waitForFunction(() => {
      const s = window.LumaTraceApp.getState();
      return s.hasProcessed && s.processedWidth === 1536 && s.processedHeight === 512 && !s.processing;
    }, null, { timeout: 180000 });
    console.log('  ✓ AI Upscale cancel + successful retry');

    // Switching away from AI Upscale restores other method panels (regression).
    await page.click('.method[data-method="balanced"]');
    aiState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!aiState.basicControlsVisible || aiState.aiUpscaleControlsVisible) {
      throw new Error('Leaving AI Upscale did not restore basic controls');
    }
    console.log('  ✓ leaving AI Upscale restores other method controls');

    // --- AI Deblurring UI (Stage 5.5C), fake Worker via engine stub ---
    await page.click('button.nav-btn[data-page="upload"]');
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 48;
      const ctx = c.getContext('2d');
      for (let y = 0; y < 48; y++) {
        for (let x = 0; x < 64; x++) {
          ctx.fillStyle = `rgb(${110 + ((x * 3) % 40)},${90 + ((y * 2) % 50)},${140})`;
          ctx.fillRect(x, y, 1, 1);
        }
      }
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      window.LumaTraceApp.loadFile(new File([blob], 'deblur-64x48.png', { type: 'image/png' }));
    });
    await page.waitForFunction(() => {
      const s = window.LumaTraceApp.getState();
      return s.hasOriginal && s.width === 64 && s.height === 48 && !s.processing;
    });
    await page.click('button.nav-btn[data-page="methods"]');
    await page.click('.method[data-method="ai-deblur-nafnet-gopro-w32"]');
    let deblurState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (
      deblurState.selectedMethod !== 'ai-deblur-nafnet-gopro-w32' ||
      !deblurState.aiDeblurControlsVisible ||
      deblurState.aiUpscaleControlsVisible ||
      deblurState.basicControlsVisible
    ) {
      throw new Error('AI Deblurring selection did not show its control panel');
    }
    if (
      !/Оригінал:\s*64\s*×\s*48/.test(deblurState.aiDeblurSizeText) ||
      !/Очікувана обробка:\s*64\s*×\s*48/.test(deblurState.aiDeblurSizeText) ||
      !/NAFNet/i.test(deblurState.aiDeblurSizeText)
    ) {
      throw new Error('AI Deblurring size preview missing: ' + deblurState.aiDeblurSizeText);
    }
    const deblurCard = await page.evaluate(() => {
      const btn = document.querySelector('.method[data-method="ai-deblur-nafnet-gopro-w32"]');
      return btn ? btn.textContent : '';
    });
    if (!/Відновлює зображення з руховим розмиттям за допомогою нейронної мережі NAFNet/.test(deblurCard)) {
      throw new Error('AI Deblurring card description mismatch: ' + deblurCard);
    }
    if (!/NAFNet-GoPro-width32/.test(deblurCard)) {
      throw new Error('AI Deblurring card missing model name: ' + deblurCard);
    }
    const deblurOver = await page.evaluate(() => window.LumaTraceApp.assessAiDeblurInput(1025, 100));
    if (deblurOver.ok || deblurOver.code !== 'INPUT_TOO_LARGE') {
      throw new Error('AI Deblurring size gate failed for oversize input');
    }
    const deblurArea = await page.evaluate(() => window.LumaTraceApp.assessAiDeblurInput(1024, 1025));
    if (deblurArea.ok || deblurArea.code !== 'INPUT_TOO_LARGE') {
      throw new Error('AI Deblurring size gate failed for >1024 side');
    }
    const deblurOk = await page.evaluate(() => ({
      a: window.LumaTraceApp.assessAiDeblurInput(384, 384),
      b: window.LumaTraceApp.assessAiDeblurInput(512, 512),
      c: window.LumaTraceApp.assessAiDeblurInput(640, 640),
      d: window.LumaTraceApp.assessAiDeblurInput(768, 768),
      e: window.LumaTraceApp.assessAiDeblurInput(1024, 1024),
      f: window.LumaTraceApp.assessAiDeblurInput(1024, 768),
      g: window.LumaTraceApp.assessAiDeblurInput(400, 400),
    }));
    if (!deblurOk.a.ok || deblurOk.a.warn) throw new Error('384×384 should be ok without time warn');
    if (!deblurOk.b.ok || deblurOk.b.warnLevel !== 'slow') throw new Error('512 should warn as slow');
    if (!deblurOk.c.ok || deblurOk.c.warnLevel !== 'slow') throw new Error('640 should warn as slow');
    if (!deblurOk.d.ok || deblurOk.d.warnLevel !== 'slow') throw new Error('768 should warn as slow');
    if (!deblurOk.e.ok || deblurOk.e.warnLevel !== 'very-slow') throw new Error('1024 should warn as very-slow');
    if (!deblurOk.f.ok || deblurOk.f.warnLevel !== 'very-slow') throw new Error('1024×768 should warn as very-slow');
    if (!deblurOk.g.ok || deblurOk.g.warnLevel !== 'notice') throw new Error('400 should warn as notice');
    console.log('  ✓ AI Deblurring method card, size preview, 1024 limits and warn tiers');

    await page.evaluate(() => {
      const engine = window.LumaTraceApp.getEngine();
      const LT = window.LumaTrace;
      window.__ltDeblurStub = { mode: 'success', calls: 0, lastProgress: null };
      engine.runUiEnhancementAsync = async function (input) {
        if (input.methodId !== 'ai-deblur-nafnet-gopro-w32') {
          throw new Error('stub expected AI Deblurring only in this test phase');
        }
        window.__ltDeblurStub.calls += 1;
        const src = input.source;
        const w = src.naturalWidth || src.width;
        const h = src.naturalHeight || src.height;
        const signal = input.signal;
        const emit = (stage, percent) => {
          window.__ltDeblurStub.lastProgress = { stage, percent };
          if (typeof input.onProgress === 'function') {
            input.onProgress({ methodId: 'ai-deblur-nafnet-gopro-w32', stage, percent, requestId: 'fake-deblur' });
          }
        };
        emit('initialize', 0);
        await new Promise((r) => setTimeout(r, 30));
        if (signal && signal.aborted) {
          return LT.createErrorResult({ message: 'cancelled', code: 'CANCELLED', methodId: 'ai-deblur-nafnet-gopro-w32' });
        }
        emit('preprocess', 5);
        await new Promise((r) => setTimeout(r, 20));
        emit('inference', 40);
        await new Promise((r) => setTimeout(r, 40));
        if (signal && signal.aborted) {
          return LT.createErrorResult({ message: 'cancelled', code: 'CANCELLED', methodId: 'ai-deblur-nafnet-gopro-w32' });
        }
        if (window.__ltDeblurStub.mode === 'cancel-wait') {
          await new Promise((r) => setTimeout(r, 400));
          if (signal && signal.aborted) {
            return LT.createErrorResult({ message: 'cancelled', code: 'CANCELLED', methodId: 'ai-deblur-nafnet-gopro-w32' });
          }
        }
        if (window.__ltDeblurStub.mode === 'quality-reject') {
          return LT.createErrorResult(
            { message: 'quality', code: 'NAFNET_QUALITY_REJECTED', methodId: 'ai-deblur-nafnet-gopro-w32' },
            [],
            { methodMeta: { 'ai-deblur-nafnet-gopro-w32': { qualityGates: { decision: 'reject' }, clipping: { clipPct: 42 } } } }
          );
        }
        if (window.__ltDeblurStub.mode === 'worker-error') {
          return LT.createErrorResult({ message: 'worker boom', code: 'WORKER_CRASHED', methodId: 'ai-deblur-nafnet-gopro-w32' });
        }
        emit('complete', 100);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#2a6';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#fe8';
        ctx.fillRect(4, 4, Math.max(1, w - 8), Math.max(1, h - 8));
        return {
          ok: true,
          image: { kind: 'canvas', width: w, height: h, canvas },
          canvas,
          steps: [{ methodId: 'ai-deblur-nafnet-gopro-w32', ok: true }],
          errors: [],
          meta: {
            uiMethod: 'ai-deblur-nafnet-gopro-w32',
            displayName: 'AI Deblurring',
            methodMeta: {
              'ai-deblur-nafnet-gopro-w32': {
                modelId: 'nafnet-gopro-w32',
                original: { width: w, height: h },
                output: { width: w, height: h },
                durationMs: 1840,
                timings: { inferenceMs: 1600 },
              },
            },
          },
        };
      };
    });

    await page.click('#apply-method');
    await page.waitForFunction(() => {
      const s = window.LumaTraceApp.getState();
      return s.hasProcessed && s.processedWidth === 64 && s.processedHeight === 48 && !s.processing;
    }, null, { timeout: 15000 });
    deblurState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (deblurState.processedWidth !== 64 || deblurState.processedHeight !== 48) {
      throw new Error('AI Deblurring must preserve original dimensions');
    }
    const compareDeblur = await page.evaluate(() => ({
      splitEnh: document.getElementById('split-enhanced').getAttribute('src'),
      exportStatus: document.getElementById('export-status').textContent,
    }));
    if (!compareDeblur.splitEnh) throw new Error('Compare was not updated after AI Deblurring');
    if (!/64/.test(compareDeblur.exportStatus) || !/48/.test(compareDeblur.exportStatus)) {
      throw new Error('Export status missing original size after AI Deblurring');
    }
    if (!/1[\.,]?8\s*с|1840\s*мс/.test(compareDeblur.exportStatus)) {
      throw new Error('Export status missing processing duration: ' + compareDeblur.exportStatus);
    }
    const deblurExport = await page.evaluate(async () => {
      const canvas = window.LumaTraceApp.getProcessedCanvas();
      const out = {};
      for (const mime of ['image/png', 'image/jpeg', 'image/webp']) {
        const { blob, filename } = await window.LumaTrace.exportProcessedImage(canvas, {
          mime,
          quality: 0.92,
          filename: 'ai-deblur',
        });
        out[mime] = { size: blob.size, w: canvas.width, h: canvas.height, filename };
      }
      return out;
    });
    for (const mime of ['image/png', 'image/jpeg', 'image/webp']) {
      const row = deblurExport[mime];
      if (!(row.size > 0) || row.w !== 64 || row.h !== 48) {
        throw new Error('AI Deblurring export failed for ' + mime);
      }
    }
    await page.waitForFunction(
      () => window.LumaTraceApp.getState().qualityMetricsStatus === 'ready',
      null,
      { timeout: 15000 }
    );
    const qmDeblur = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!/64/.test(qmDeblur.qualityRows.resolution.original) || !/48/.test(qmDeblur.qualityRows.resolution.enhanced)) {
      throw new Error('Deblur quality metrics missing 64×48: ' + JSON.stringify(qmDeblur.qualityRows.resolution));
    }
    if (qmDeblur.qualitySharpnessComparable === 'no') {
      throw new Error('Same-size deblur sharpness should be comparable');
    }
    const qmDeblurFingerprint = JSON.stringify({
      rows: qmDeblur.qualityRows,
      analysis: qmDeblur.qualityAnalysisText,
      summary: qmDeblur.qualityAnalysisSummary,
    });
    assertEnhancementAnalysis(qmDeblur, (_state, text) => {
      if (!/рухового розмиття/.test(text) || !/не доводять успішного відновлення/.test(text)) {
        throw new Error('Deblur analysis must not claim motion-blur restoration: ' + text);
      }
    });
    console.log('  ✓ AI Deblurring apply, Compare and full-resolution export (fake Worker)');
    console.log('  ✓ automatic analysis describes deblur metrics without claiming restoration');

    // Cancel mid-flight then retry.
    // Do not return applyFilter's Promise from evaluate — otherwise Playwright waits until completion.
    await page.evaluate(() => {
      window.__ltDeblurStub.mode = 'cancel-wait';
    });
    await page.evaluate(() => {
      window.LumaTraceApp.applyFilter('ai-deblur-nafnet-gopro-w32');
    });
    await page.waitForFunction(
      () => window.LumaTraceApp.getState().processing && window.LumaTraceApp.getState().aiDeblurAbortActive,
      null,
      { timeout: 10000 }
    );
    await page.waitForFunction(() => /інференс|ініціалізація|підготовка/i.test(window.LumaTraceApp.getState().aiDeblurProgressText), null, {
      timeout: 10000,
    });
    const deblurCancelled = await page.evaluate(() => window.LumaTraceApp.cancelAiDeblur());
    if (!deblurCancelled) throw new Error('cancelAiDeblur returned false while processing');
    await page.waitForFunction(() => !window.LumaTraceApp.getState().processing, null, { timeout: 15000 });
    const afterCancel = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!afterCancel.hasProcessed || afterCancel.processedWidth !== 64) {
      throw new Error('Cancel must retain the previous successful AI Deblurring result');
    }
    const afterCancelFingerprint = JSON.stringify({
      rows: afterCancel.qualityRows,
      analysis: afterCancel.qualityAnalysisText,
      summary: afterCancel.qualityAnalysisSummary,
    });
    if (afterCancel.qualityMetricsStatus !== 'ready' || afterCancelFingerprint !== qmDeblurFingerprint) {
      throw new Error('Cancel must keep the previous quality-metrics snapshot');
    }
    console.log('  ✓ quality metrics preserved after cancellation');
    await page.evaluate(() => {
      window.__ltDeblurStub.mode = 'success';
    });
    await page.click('#apply-method');
    await page.waitForFunction(() => {
      const s = window.LumaTraceApp.getState();
      return s.hasProcessed && s.processedWidth === 64 && !s.processing && s.qualityMetricsStatus === 'ready';
    }, null, { timeout: 15000 });
    const qmBeforeReject = await page.evaluate(() => {
      const s = window.LumaTraceApp.getState();
      return JSON.stringify({
        rows: s.qualityRows,
        analysis: s.qualityAnalysisText,
        summary: s.qualityAnalysisSummary,
      });
    });
    console.log('  ✓ AI Deblurring cancel + successful retry');

    // Quality rejection must not replace Enhanced / Compare.
    const beforeReject = await page.evaluate(() => {
      const canvas = window.LumaTraceApp.getProcessedCanvas();
      const ctx = canvas.getContext('2d');
      const px = ctx.getImageData(8, 8, 1, 1).data;
      return { w: canvas.width, h: canvas.height, r: px[0], g: px[1], b: px[2] };
    });
    await page.evaluate(() => {
      window.__ltDeblurStub.mode = 'quality-reject';
    });
    await page.click('#apply-method');
    await page.waitForFunction(() => !window.LumaTraceApp.getState().processing, null, { timeout: 15000 });
    const afterReject = await page.evaluate(() => {
      const s = window.LumaTraceApp.getState();
      const canvas = window.LumaTraceApp.getProcessedCanvas();
      const ctx = canvas.getContext('2d');
      const px = ctx.getImageData(8, 8, 1, 1).data;
      return {
        hasProcessed: s.hasProcessed,
        toast: s.toastText,
        statusMode: s.statusMode,
        w: canvas.width,
        h: canvas.height,
        r: px[0],
        g: px[1],
        b: px[2],
      };
    });
    if (!afterReject.hasProcessed || afterReject.w !== beforeReject.w || afterReject.r !== beforeReject.r) {
      throw new Error('Quality reject must not replace the previous Enhanced canvas');
    }
    if (
      !/не змогла безпечно відновити/i.test(afterReject.toast) ||
      !/інший тип розмиття/i.test(afterReject.toast) ||
      !/NAFNET_QUALITY_REJECTED/.test(afterReject.toast)
    ) {
      throw new Error('Quality reject toast missing Ukrainian message: ' + afterReject.toast);
    }
    const qmAfterReject = await page.evaluate(() => window.LumaTraceApp.getState());
    const afterRejectFingerprint = JSON.stringify({
      rows: qmAfterReject.qualityRows,
      analysis: qmAfterReject.qualityAnalysisText,
      summary: qmAfterReject.qualityAnalysisSummary,
    });
    if (qmAfterReject.qualityMetricsStatus !== 'ready' || afterRejectFingerprint !== qmBeforeReject) {
      throw new Error('Quality rejection must not replace quality metrics with a rejected result');
    }
    console.log('  ✓ AI Deblurring quality rejection keeps prior result');
    console.log('  ✓ quality metrics preserved after NAFNet quality rejection');

    await page.evaluate(() => {
      window.__ltDeblurStub.mode = 'worker-error';
    });
    await page.click('#apply-method');
    await page.waitForFunction(() => !window.LumaTraceApp.getState().processing, null, { timeout: 15000 });
    const afterWorkerErr = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!afterWorkerErr.hasProcessed || afterWorkerErr.processedWidth !== 64) {
      throw new Error('Worker error must not clear the previous Enhanced result');
    }
    console.log('  ✓ AI Deblurring worker error keeps prior result');

    // Switch Upscale ↔ Deblurring panels.
    await page.click('.method[data-method="ai-upscale-x4"]');
    deblurState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!deblurState.aiUpscaleControlsVisible || deblurState.aiDeblurControlsVisible) {
      throw new Error('Switching to AI Upscale did not hide AI Deblurring controls');
    }
    await page.click('.method[data-method="ai-deblur-nafnet-gopro-w32"]');
    deblurState = await page.evaluate(() => window.LumaTraceApp.getState());
    if (!deblurState.aiDeblurControlsVisible || deblurState.aiUpscaleControlsVisible) {
      throw new Error('Switching to AI Deblurring did not hide AI Upscale controls');
    }
    console.log('  ✓ switching between AI Deblurring and AI Upscale');

    await page.evaluate(() => window.LumaTraceApp.clearImage());
    await page.waitForFunction(() => !window.LumaTraceApp.getState().hasOriginal);
    await page.evaluate(() => window.LumaTraceApp.applyFilter('balanced'));
    await page.waitForTimeout(250);
    if (await page.evaluate(() => window.LumaTraceApp.getState().hasProcessed)) {
      throw new Error('Enhancement should not succeed without an image');
    }
    console.log('  ✓ error handling without uploaded image');

    if (errors.length) throw new Error('Page errors: ' + errors.join('; '));
    console.log('\nBrowser smoke test passed.');
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error('\nBrowser smoke test FAILED:', err);
  process.exit(1);
});
