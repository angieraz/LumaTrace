/**
 * LumaTrace Stages 4.2C/4.2D — isolated browser verification of the tiled SR module Worker.
 * Opens only tests/sr-worker-browser.html in headless Chromium (no application UI).
 * Every operation has a timeout and the whole run is killed after a hard limit.
 *
 * Usage: node scripts/run-sr-worker-browser.mjs
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { createRequire } from 'module';

const HARD_LIMIT_MS = 420000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (!process.env.LUMATRACE_SR_CHILD) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    timeout: HARD_LIMIT_MS,
    killSignal: 'SIGKILL',
    env: { ...process.env, LUMATRACE_SR_CHILD: '1' },
  });
  if (result.error && result.error.code === 'ETIMEDOUT') {
    console.error(`\n✗ Browser verification killed after hard limit of ${HARD_LIMIT_MS}ms.`);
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

// Node reference for the deterministic 32×24 image (same adapter, same model, same ORT build).
const frames = require(path.join(root, 'core', 'image-frame.js'));
require(path.join(root, 'core', 'result.js'));
const SRA = require(path.join(root, 'core', 'adapters', 'super-resolution-adapter.js'));
const ORT = require(path.join(root, 'core', 'adapters', 'onnx-runtime-adapter.js'));
const SRT = require(path.join(root, 'core', 'adapters', 'super-resolution-tiling.js'));
function naturalFrame(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      data[p] = Math.round((255 * x) / Math.max(1, w - 1));
      data[p + 1] = Math.round((255 * y) / Math.max(1, h - 1));
      data[p + 2] = ((x >> 2) + (y >> 2)) & 1 ? 220 : 35;
      data[p + 3] = 255;
    }
  }
  return frames.createFrameFromBuffer(w, h, data);
}
const ortDir = path.join(root, 'vendor', 'onnxruntime');
const session = {
  runtime: { moduleUrl: pathToFileURL(path.join(ortDir, 'ort.wasm.min.mjs')).href, wasmPaths: pathToFileURL(ortDir).href + '/', numThreads: 1 },
  modelBytes: new Uint8Array(fs.readFileSync(path.join(root, 'vendor', 'models', 'realesr-general-x4v3', 'realesr-general-x4v3.onnx'))),
};
const reference = await SRA.upscaleImageFrameX4(naturalFrame(32, 24), { session });
const tiledReference = await SRT.upscaleImageFrameX4Tiled(naturalFrame(72, 40), { session, tileSize: 32 });
await ORT.releaseSuperResolutionSession();
if (!reference.ok || !tiledReference.ok) {
  console.error('Node reference failed:', reference.errors, tiledReference.errors);
  process.exit(1);
}

function diffAgainst(values, ref) {
  if (!Array.isArray(values)) return { differingBytes: null, maxAbsDiff: null, bytes: ref.length };
  let count = values.length === ref.length ? 0 : Math.abs(values.length - ref.length);
  let max = 0;
  values.forEach((v, i) => {
    const d = Math.abs(v - ref[i]);
    if (d) count += 1;
    if (d > max) max = d;
  });
  return { differingBytes: count, maxAbsDiff: max, bytes: ref.length };
}

// Optional real photograph, read locally and handed to the page as bytes (never copied into the repo).
const photoCandidates = [process.env.SR_REAL_IMAGE, 'C:\\Windows\\Web\\Wallpaper\\Theme1\\img1.jpg'].filter(Boolean);
const photoPath = photoCandidates.find((p) => fs.existsSync(p) && /\.jpe?g$/i.test(p));
const realPhoto = photoPath ? { name: path.basename(photoPath), base64: fs.readFileSync(photoPath).toString('base64') } : null;
const artifactDir = path.join(os.tmpdir(), 'lumatrace-sr-browser');

const server = createDevServer({ rootDir: root });
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const base = `http://127.0.0.1:${server.address().port}`;
console.log('SR worker browser verification server', base);

const requests = [];
const failedRequests = [];
const badResponses = [];
const pageErrors = [];
const consoleErrors = [];
const workers = [];
let browser = null;
let page = null;
let report = null;

try {
  browser = await playwright.chromium.launch({ headless: true, timeout: 30000 });
  const context = await browser.newContext();
  context.setDefaultTimeout(30000);
  context.on('request', (req) => requests.push(req.url()));
  context.on('requestfailed', (req) => failedRequests.push({ url: req.url(), error: req.failure() && req.failure().errorText }));
  context.on('response', (res) => {
    if (res.status() >= 400) badResponses.push({ url: res.url(), status: res.status() });
  });
  page = await context.newPage();
  if (realPhoto) {
    await page.addInitScript((photo) => {
      window.__srRealPhoto = photo;
    }, realPhoto);
  }
  page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('worker', (w) => workers.push(w.url()));

  await page.goto(base + '/tests/sr-worker-browser.html', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(
    () => window.__srWorkerBrowser && window.__srWorkerBrowser.status !== 'running',
    null,
    { timeout: 360000, polling: 250 }
  );
  const pageReport = await page.evaluate(() => window.__srWorkerBrowser, null);

  const singleCmp = diffAgainst(pageReport.deterministic, reference.image.data);
  const tiledCmp = diffAgainst(pageReport.deterministicTiled, tiledReference.image.data);
  delete pageReport.deterministic;
  delete pageReport.deterministicTiled;
  let photoArtifacts = null;
  if (pageReport.photo) {
    fs.mkdirSync(artifactDir, { recursive: true });
    photoArtifacts = {};
    for (const [key, dataUrl] of Object.entries(pageReport.photo)) {
      const file = path.join(artifactDir, `real-photo-${key}.png`);
      fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
      photoArtifacts[key] = file;
    }
    delete pageReport.photo;
  }

  const external = requests.filter((u) => !u.startsWith(base) && !u.startsWith('data:') && !u.startsWith('blob:'));
  const assetHits = {
    worker: requests.some((u) => u.endsWith('/core/workers/super-resolution.worker.js')),
    ortModule: requests.some((u) => u.endsWith('/vendor/onnxruntime/ort.wasm.min.mjs')),
    ortGlue: requests.some((u) => u.endsWith('/vendor/onnxruntime/ort-wasm-simd-threaded.mjs')),
    ortWasm: requests.some((u) => u.endsWith('/vendor/onnxruntime/ort-wasm-simd-threaded.wasm')),
    model: requests.some((u) => u.endsWith('/vendor/models/realesr-general-x4v3/realesr-general-x4v3.onnx')),
  };

  const problems = [];
  if (pageReport.status !== 'ok') problems.push('page status ' + pageReport.status + (pageReport.error ? ': ' + pageReport.error : ''));
  if (pageErrors.length) problems.push('page errors');
  if (consoleErrors.length) problems.push('console errors');
  if (failedRequests.length) problems.push('failed requests');
  if (badResponses.length) problems.push('HTTP >= 400 responses');
  if (external.length) problems.push('non-local requests');
  if (!Object.values(assetHits).every(Boolean)) problems.push('expected local assets not requested by the worker');
  if (singleCmp.differingBytes !== 0) problems.push(`browser output differs from Node reference (${singleCmp.differingBytes} bytes, max ${singleCmp.maxAbsDiff})`);
  if (tiledCmp.differingBytes !== 0) problems.push(`browser tiled output differs from Node tiled reference (${tiledCmp.differingBytes} bytes, max ${tiledCmp.maxAbsDiff})`);

  report = {
    status: problems.length ? 'failed' : 'ok',
    problems,
    base,
    steps: pageReport.steps,
    uncaught: pageReport.uncaught,
    nodeComparison: { singleTile32x24: singleCmp, tiled72x40: tiledCmp },
    realPhoto: realPhoto ? realPhoto.name : null,
    photoArtifacts,
    assetHits,
    workerScripts: workers,
    localRequests: requests.length,
    externalRequests: external,
    failedRequests,
    badResponses,
    pageErrors,
    consoleErrors,
  };
} catch (err) {
  let partial = null;
  if (page) {
    partial = await Promise.race([
      page.evaluate(() => {
        const r = window.__srWorkerBrowser;
        return r ? { status: r.status, steps: r.steps, uncaught: r.uncaught, log: document.getElementById('out').textContent } : null;
      }),
      new Promise((resolve) => setTimeout(() => resolve('page unresponsive (evaluate timed out after 5000ms)'), 5000)),
    ]).catch((e) => 'evaluate failed: ' + e.message);
  }
  report = {
    status: 'failed',
    error: String((err && err.message) || err),
    pageState: partial,
    requests: requests.slice(-20),
    failedRequests,
    badResponses,
    pageErrors,
    consoleErrors,
  };
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
}

console.log(JSON.stringify(report, null, 2));
process.exit(report.status === 'ok' ? 0 : 1);
