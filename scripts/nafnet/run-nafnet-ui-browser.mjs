/**
 * Stage 5.5C — real Chromium UI verification of AI Deblurring with the production
 * NAFNet-GoPro-width32 ONNX (not a stub). Opens /frontend/ and drives Apply.
 *
 * Usage: node scripts/nafnet/run-nafnet-ui-browser.mjs
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { createRequire } from 'module';

const HARD_LIMIT_MS = 600000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE = path.join(
  root,
  'docs',
  'research',
  'final-deblur-comparison',
  'input',
  'photo_img1_motion.png'
);

if (!process.env.LUMATRACE_NAFNET_UI_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_NAFNET_UI_CHILD: '1' },
  });
  if (result.error && result.error.code === 'ETIMEDOUT') {
    console.error(`\n✗ NAFNet UI browser verification killed after ${HARD_LIMIT_MS}ms.`);
    process.exit(1);
  }
  process.exit(result.status === null ? 1 : result.status);
}

const require = createRequire(import.meta.url);
const playwrightPath = path.join(root, 'node_modules', 'playwright');
if (!fs.existsSync(playwrightPath)) {
  console.error('Playwright is not available under node_modules/playwright');
  process.exit(1);
}
if (!fs.existsSync(FIXTURE)) {
  console.error('Missing motion-blur fixture:', FIXTURE);
  process.exit(1);
}

const playwright = require(playwrightPath);
const { createDevServer } = await import(pathToFileURL(path.join(root, 'scripts', 'dev-server.mjs')).href);

const server = createDevServer({ rootDir: root });
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const base = `http://127.0.0.1:${server.address().port}`;
console.log('NAFNet UI browser verification server', base);

const requests = [];
const failedRequests = [];
const badResponses = [];
const pageErrors = [];
const consoleErrors = [];
let browser = null;

function fail(message) {
  throw new Error(message);
}

try {
  browser = await playwright.chromium.launch({ headless: true, timeout: 30000 });
  const context = await browser.newContext();
  context.setDefaultTimeout(60000);
  context.on('request', (req) => requests.push(req.url()));
  context.on('requestfailed', (req) =>
    failedRequests.push({ url: req.url(), error: req.failure() && req.failure().errorText })
  );
  context.on('response', (res) => {
    if (res.status() >= 400) badResponses.push({ url: res.url(), status: res.status() });
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });

  await page.goto(base + '/frontend/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.LumaTrace && window.LumaTraceApp, null, { timeout: 30000 });

  const card = await page.evaluate(() => {
    const btn = document.querySelector('.method[data-method="ai-deblur-nafnet-gopro-w32"]');
    return btn ? btn.textContent : '';
  });
  if (!/AI Deblurring/.test(card)) fail('AI Deblurring card missing: ' + card);
  if (!/Відновлює зображення з руховим розмиттям за допомогою нейронної мережі NAFNet/.test(card)) {
    fail('Card description mismatch: ' + card);
  }
  if (!/NAFNet-GoPro-width32/.test(card)) fail('Card missing model name: ' + card);
  console.log('  ✓ method card copy and model name');

  await page.setInputFiles('#file-input', FIXTURE);
  await page.waitForFunction(() => {
    const s = window.LumaTraceApp.getState();
    return s.hasOriginal && s.width === 256 && s.height === 256 && !s.processing;
  });

  await page.click('button.nav-btn[data-page="methods"]');
  await page.click('.method[data-method="ai-deblur-nafnet-gopro-w32"]');
  const selected = await page.evaluate(() => window.LumaTraceApp.getState());
  if (
    selected.selectedMethod !== 'ai-deblur-nafnet-gopro-w32' ||
    !selected.aiDeblurControlsVisible ||
    selected.aiUpscaleControlsVisible
  ) {
    fail('Selecting AI Deblurring did not show its panel');
  }
  if (
    !/Оригінал:\s*256\s*×\s*256/.test(selected.aiDeblurSizeText) ||
    !/Очікувана обробка:\s*256\s*×\s*256/.test(selected.aiDeblurSizeText)
  ) {
    fail('Size panel missing original/processing dimensions: ' + selected.aiDeblurSizeText);
  }
  if (selected.aiDeblurWarningVisible) fail('256×256 should not show a long-processing warning');

  const over = await page.evaluate(() => ({
    side: window.LumaTraceApp.assessAiDeblurInput(1025, 256),
    ok1024: window.LumaTraceApp.assessAiDeblurInput(1024, 1024),
  }));
  if (over.side.ok || over.side.code !== 'INPUT_TOO_LARGE') fail('Over-limit image must be rejected');
  if (!over.ok1024.ok || over.ok1024.warnLevel !== 'very-slow') fail('1024×1024 must be accepted with very-slow warning');
  console.log('  ✓ size panel, 256×256 accept, 1024 accept, oversize reject');

  const started = Date.now();
  await page.click('#apply-method');
  await page.waitForFunction(
    () => {
      const s = window.LumaTraceApp.getState();
      return s.processing || /ініціалізація|інференс|підготовка/i.test(s.aiDeblurProgressText);
    },
    null,
    { timeout: 20000 }
  );
  const during = await page.evaluate(() => window.LumaTraceApp.getState());
  if (!during.aiDeblurProgressVisible) fail('Progress UI was not shown');
  console.log('  ✓ progress visible:', during.aiDeblurProgressText);

  await page.waitForFunction(() => !window.LumaTraceApp.getState().processing, null, {
    timeout: 480000,
    polling: 500,
  });
  const wallMs = Date.now() - started;
  const after = await page.evaluate(() => window.LumaTraceApp.getState());
  if (after.statusMode === 'error' || /NAFNET_QUALITY_REJECTED|не змогла безпечно/.test(after.toastText)) {
    fail('Quality gates rejected the motion-blur fixture: ' + after.toastText);
  }
  if (!after.hasProcessed || after.processedWidth !== 256 || after.processedHeight !== 256) {
    fail(
      'Expected 256×256 processed result, got ' +
        after.processedWidth +
        '×' +
        after.processedHeight +
        ' toast=' +
        after.toastText
    );
  }
  if (!/256/.test(after.exportStatus) || !/(мс|с|хв)/.test(after.exportStatus)) {
    fail('Export status missing dimensions or duration: ' + after.exportStatus);
  }
  if (!(after.lastDurationMs > 0)) fail('Missing processing duration metadata');

  const compare = await page.evaluate(() => ({
    split: document.getElementById('split-enhanced').getAttribute('src'),
    side: document.getElementById('side-enhanced').getAttribute('src'),
  }));
  if (!compare.split) fail('Compare split view was not updated');

  await page.click('button.nav-btn[data-page="compare"]');
  await page.waitForSelector('#page-compare.active', { timeout: 10000 });
  await page.click('#side-mode');
  const sideVisible = await page.evaluate(() => !document.getElementById('side-view').classList.contains('hidden'));
  if (!sideVisible) fail('Side-by-side compare did not open');
  await page.click('#split-mode');
  const splitVisible = await page.evaluate(() => !document.getElementById('split-view').classList.contains('hidden'));
  if (!splitVisible) fail('Split compare did not restore');

  const exported = await page.evaluate(async () => {
    const canvas = window.LumaTraceApp.getProcessedCanvas();
    const out = {};
    for (const mime of ['image/png', 'image/jpeg', 'image/webp']) {
      const { blob, filename } = await window.LumaTrace.exportProcessedImage(canvas, {
        mime,
        quality: 0.92,
        filename: 'nafnet-ui',
      });
      out[mime] = { size: blob.size, w: canvas.width, h: canvas.height, filename };
    }
    return out;
  });
  for (const mime of ['image/png', 'image/jpeg', 'image/webp']) {
    const row = exported[mime];
    if (!(row.size > 0) || row.w !== 256 || row.h !== 256) fail('Export failed for ' + mime);
  }

  await page.click('button.nav-btn[data-page="methods"]');
  await page.waitForSelector('#page-methods.active', { timeout: 10000 });
  await page.click('.method[data-method="ai-upscale-x4"]');
  const up = await page.evaluate(() => window.LumaTraceApp.getState());
  if (!up.aiUpscaleControlsVisible || up.aiDeblurControlsVisible) fail('Switching to AI Upscale did not restore its panel');
  await page.click('.method[data-method="ai-deblur-nafnet-gopro-w32"]');
  const back = await page.evaluate(() => window.LumaTraceApp.getState());
  if (!back.aiDeblurControlsVisible || back.aiUpscaleControlsVisible) fail('Returning to AI Deblurring lost its panel');
  if (!back.hasProcessed || back.processedWidth !== 256) fail('Switching methods must keep the NAFNet result');

  const cdnHits = requests.filter(
    (u) =>
      /cdn\.|unpkg\.com|jsdelivr|googleapis|gstatic|cloudflare/i.test(u) ||
      (!u.startsWith(base) && !u.startsWith('blob:') && !u.startsWith('data:'))
  );
  if (pageErrors.length) fail('Page errors: ' + pageErrors.join('; '));
  if (failedRequests.length) fail('Failed requests: ' + JSON.stringify(failedRequests));
  if (badResponses.length) fail('HTTP errors: ' + JSON.stringify(badResponses));
  if (cdnHits.length) fail('CDN/external hits: ' + cdnHits.join(', '));

  const report = {
    status: 'ok',
    fixture: 'photo_img1_motion.png',
    input: '256x256',
    output: after.processedWidth + 'x' + after.processedHeight,
    wallClockMs: wallMs,
    durationMs: after.lastDurationMs,
    exportStatus: after.exportStatus,
    export: exported,
  };
  console.log(JSON.stringify(report, null, 2));
  console.log(
    `\n✓ NAFNet UI browser verification PASSED (${report.input} → ${report.output}, wall ${wallMs} ms, meta ${Math.round(after.lastDurationMs)} ms)`
  );
} catch (err) {
  console.error('NAFNet UI browser verification FAILED:', err && err.stack ? err.stack : err);
  if (pageErrors.length) console.error('pageErrors', pageErrors);
  if (consoleErrors.length) console.error('consoleErrors', consoleErrors.slice(0, 20));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

process.exit(process.exitCode || 0);
