/**
 * Headless Chromium verification of Restormer ORT Web WASM (research page only).
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { createRequire } from 'module';

const HARD_LIMIT_MS = 900000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

if (!process.env.LUMATRACE_RESTORMER_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_RESTORMER_CHILD: '1' },
  });
  process.exit(result.status === null ? 1 : result.status);
}

const require = createRequire(import.meta.url);
const playwright = require(path.join(root, 'node_modules', 'playwright'));
const { createDevServer } = await import(pathToFileURL(path.join(root, 'scripts', 'dev-server.mjs')).href);

const server = createDevServer({ rootDir: root });
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const base = `http://127.0.0.1:${server.address().port}`;
console.log('Restormer WASM browser verification server', base);

const pageErrors = [];
const consoleErrors = [];
const failedRequests = [];
const badResponses = [];
const cdnOrExternalHits = [];
let browser = null;
let report = null;

try {
  browser = await playwright.chromium.launch({ headless: true, timeout: 30000 });
  const context = await browser.newContext();
  context.setDefaultTimeout(120000);
  context.on('requestfailed', (req) =>
    failedRequests.push({ url: req.url(), error: req.failure() && req.failure().errorText })
  );
  context.on('response', (res) => {
    if (res.status() >= 400) badResponses.push({ url: res.url(), status: res.status() });
  });
  context.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(base) && !u.startsWith('blob:') && !u.startsWith('data:')) {
      cdnOrExternalHits.push(u);
    }
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });

  await page.goto(base + '/tests/restormer-wasm-browser.html', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  await page.waitForFunction(
    () => window.__restormerWasmBrowser && window.__restormerWasmBrowser.status !== 'running',
    null,
    { timeout: 780000, polling: 500 }
  );
  report = await page.evaluate(() => window.__restormerWasmBrowser);
} finally {
  if (browser) await browser.close();
  await new Promise((r) => server.close(r));
}

const out = {
  status: report && report.status === 'ok' && !cdnOrExternalHits.length && !pageErrors.length ? 'ok' : 'error',
  page: report,
  pageErrors,
  consoleErrors,
  failedRequests,
  badResponses,
  cdnOrExternalHits,
};
const outPath = path.join(root, 'docs', 'research', 'restormer-dpdd', 'wasm-browser.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
if (out.status !== 'ok') {
  console.error('✗ Browser Restormer WASM verification FAILED');
  process.exit(1);
}
console.log('✓ Browser Restormer WASM verification PASSED');
process.exit(0);
