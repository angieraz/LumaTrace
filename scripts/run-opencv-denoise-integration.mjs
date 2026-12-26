/**
 * Stage 3.3 — OpenCV denoising integration tests (Chromium + local WASM).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { createRequire } from 'module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const playwrightPath = path.join(root, 'node_modules', 'playwright');
if (!fs.existsSync(playwrightPath)) {
  console.error('Playwright is not available under node_modules/playwright');
  process.exit(1);
}
const playwright = require(playwrightPath);

const { createDevServer } = await import(
  pathToFileURL(path.join(root, 'scripts', 'dev-server.mjs')).href
);

const TIMEOUT_MS = 60000;
const server = createDevServer({ rootDir: root });
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;
console.log('denoise integration server', base);

const browser = await playwright.chromium.launch({ headless: true });
const page = await browser.newPage();
const consoleLines = [];
const pageErrors = [];
const failedRequests = [];

page.on('console', (m) => consoleLines.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
page.on('requestfailed', (req) => {
  failedRequests.push({
    url: req.url(),
    error: req.failure() && req.failure().errorText,
  });
});

let report;
try {
  await page.goto(base + '/tests/opencv-denoise-integration.html', {
    waitUntil: 'domcontentloaded',
    timeout: 20000,
  });

  await page.waitForFunction(
    () =>
      window.__denoiseIntegration &&
      (window.__denoiseIntegration.status === 'ok' ||
        window.__denoiseIntegration.status === 'error'),
    null,
    { timeout: TIMEOUT_MS }
  );

  const payload = await page.evaluate(() => ({
    report: window.__denoiseIntegration,
    log: document.getElementById('out') && document.getElementById('out').textContent,
  }));

  report = {
    status: payload.report.status,
    base,
    report: payload.report,
    pageErrors,
    failedRequests,
    consoleLines: consoleLines.slice(0, 50),
  };
} catch (err) {
  let partial = null;
  try {
    partial = await page.evaluate(() => ({
      report: window.__denoiseIntegration || null,
      log: document.getElementById('out') && document.getElementById('out').textContent,
    }));
  } catch {
    // ignore
  }
  report = {
    status: 'failed',
    error: String((err && err.message) || err),
    partial,
    pageErrors,
    failedRequests,
    consoleLines: consoleLines.slice(0, 50),
  };
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

console.log(JSON.stringify(report, null, 2));
process.exit(report.status === 'ok' ? 0 : 1);
