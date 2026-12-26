/**
 * Stage 5.2B — headless Chromium verification of NAFNet ORT Web WASM.
 * Opens only tests/nafnet-wasm-browser.html (not the LumaTrace app UI).
 *
 * Usage: node scripts/nafnet/run-nafnet-wasm-browser.mjs
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { createRequire } from 'module';

const HARD_LIMIT_MS = 900000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

if (!process.env.LUMATRACE_NAFNET_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_NAFNET_CHILD: '1' },
  });
  if (result.error && result.error.code === 'ETIMEDOUT') {
    console.error(`\n✗ Browser NAFNet verification killed after hard limit of ${HARD_LIMIT_MS}ms.`);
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
const playwright = require(playwrightPath);
const { createDevServer } = await import(pathToFileURL(path.join(root, 'scripts', 'dev-server.mjs')).href);

const server = createDevServer({ rootDir: root });
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const base = `http://127.0.0.1:${server.address().port}`;
console.log('NAFNet WASM browser verification server', base);

const requests = [];
const failedRequests = [];
const badResponses = [];
const pageErrors = [];
const consoleErrors = [];
let browser = null;
let report = null;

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

  await page.goto(base + '/tests/nafnet-wasm-browser.html', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  await page.waitForFunction(
    () => window.__nafnetWasmBrowser && window.__nafnetWasmBrowser.status !== 'running',
    null,
    { timeout: 780000, polling: 500 }
  );
  const pageReport = await page.evaluate(() => window.__nafnetWasmBrowser);

  const cdnHits = requests.filter(
    (u) =>
      /cdn\.|unpkg\.com|jsdelivr|googleapis|gstatic|cloudflare/i.test(u) ||
      (!u.startsWith(base) && !u.startsWith('blob:') && !u.startsWith('data:'))
  );

  report = {
    status: pageReport.status,
    base,
    page: pageReport,
    pageErrors,
    consoleErrors,
    failedRequests,
    badResponses,
    requestCount: requests.length,
    cdnOrExternalHits: cdnHits,
    requestsSample: requests.slice(0, 40),
  };

  const ok =
    pageReport.status === 'ok' &&
    !pageErrors.length &&
    !failedRequests.length &&
    !badResponses.length &&
    !cdnHits.length &&
    !(pageReport.uncaught && pageReport.uncaught.length);

  console.log(JSON.stringify(report, null, 2));
  if (!ok) {
    console.error('\n✗ Browser NAFNet WASM verification FAILED');
    process.exitCode = 1;
  } else {
    console.log('\n✓ Browser NAFNet WASM verification PASSED');
    console.log(
      `sessionCreateMs=${pageReport.sessionCreateMs}; inferences=${pageReport.inference.length}`
    );
  }
} catch (err) {
  console.error('Browser runner error:', err && err.stack ? err.stack : err);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

process.exit(process.exitCode || 0);
