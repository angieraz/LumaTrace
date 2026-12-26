/**
 * Stage 3.2B — one controlled OpenCV runtime verification (no retries).
 */
import http from 'http';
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

const TIMEOUT_MS = 30000;
const server = createDevServer({ rootDir: root });
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;
console.log('diagnostic server', base);

const browser = await playwright.chromium.launch({ headless: true });
const page = await browser.newPage();
const consoleLines = [];
const pageErrors = [];
const failedRequests = [];

page.on('console', (m) => consoleLines.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
page.on('requestfailed', (req) => {
  failedRequests.push({
    url: req.url(),
    error: req.failure() && req.failure().errorText,
  });
});

let report;
try {
  await page.goto(base + '/tests/opencv-runtime-verify.html', {
    waitUntil: 'domcontentloaded',
    timeout: 20000,
  });

  await page.waitForFunction(
    () =>
      window.__opencvVerify &&
      (window.__opencvVerify.status === 'ok' ||
        window.__opencvVerify.status === 'error'),
    null,
    { timeout: TIMEOUT_MS + 5000 }
  );

  const payload = await page.evaluate(() => ({
    verify: window.__opencvVerify,
    log: document.getElementById('out') && document.getElementById('out').textContent,
  }));

  report = {
    status: payload.verify.status,
    base,
    verify: payload.verify,
    pageErrors,
    failedRequests,
    consoleLines: consoleLines.slice(0, 40),
  };
} catch (err) {
  let partial = null;
  try {
    partial = await page.evaluate(() => ({
      verify: window.__opencvVerify || null,
      log: document.getElementById('out') && document.getElementById('out').textContent,
    }));
  } catch {}
  report = {
    status: 'failed',
    error: String(err && err.message || err),
    partial,
    pageErrors,
    failedRequests,
    consoleLines: consoleLines.slice(0, 40),
  };
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

console.log(JSON.stringify(report, null, 2));
process.exit(report.status === 'ok' ? 0 : 1);
