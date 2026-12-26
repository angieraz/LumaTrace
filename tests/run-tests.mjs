/**
 * LumaTrace — lightweight Node test runner (Stages 1–2).
 */
import { createRequire } from 'module';
import assert from 'assert/strict';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { fileURLToPath, pathToFileURL } from 'url';
import { registerQualityMetricTests } from './quality-metrics.mjs';
import { registerEnhancementAnalysisTests } from './enhancement-analysis.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadCore() {
  delete globalThis.LumaTrace;
  const files = [
    'image-io.js',
    'analysis.js',
    'enhance.js',
    'export.js',
    'image-frame.js',
    'quality/metric-utils.js',
    'quality/quality-metrics.js',
    'quality/enhancement-analysis.js',
    'result.js',
    'registry.js',
    'pipeline.js',
    'opencv/opencv-loader.js',
    'adapters/opencv-adapter.js',
    'methods/builtin.js',
    'methods/clahe.js',
    'methods/opencv-filter-utils.js',
    'methods/median-blur.js',
    'methods/gaussian-blur.js',
    'methods/bilateral-filter.js',
    'methods/denoising.js',
    'methods/unsharp-mask.js',
    'methods/deblurring.js',
    'workers/super-resolution-client.js',
    'methods/super-resolution.js',
    'workers/nafnet-deblur-client.js',
    'methods/nafnet-deblur.js',
    'engine.js',
  ];
  for (const file of files) {
    const resolved = require.resolve(path.join(root, 'core', file));
    delete require.cache[resolved];
    require(resolved);
  }
  return globalThis.LumaTrace;
}

const LT = loadCore();
const imageIo = require(path.join(root, 'core', 'image-io.js'));
const analysis = require(path.join(root, 'core', 'analysis.js'));
const enhance = require(path.join(root, 'core', 'enhance.js'));
const exportApi = require(path.join(root, 'core', 'export.js'));

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    failures.push({ name, err });
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    failures.push({ name, err });
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
  }
}

function solidBuffer(width, height, rgb, alpha = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = alpha;
  }
  return data;
}

console.log('\nLumaTrace core tests\n');

console.log('Project launch / structure');
test('frontend entry point exists', () => {
  assert.ok(fs.existsSync(path.join(root, 'frontend', 'index.html')));
});
test('core modules exist', () => {
  for (const file of [
    'image-io.js',
    'analysis.js',
    'enhance.js',
    'export.js',
    'image-frame.js',
    'quality/metric-utils.js',
    'quality/quality-metrics.js',
    'quality/enhancement-analysis.js',
    'result.js',
    'registry.js',
    'pipeline.js',
    'opencv/opencv-loader.js',
    'adapters/opencv-adapter.js',
    'methods/builtin.js',
    'methods/clahe.js',
    'methods/opencv-filter-utils.js',
    'methods/median-blur.js',
    'methods/gaussian-blur.js',
    'methods/bilateral-filter.js',
    'methods/denoising.js',
    'methods/unsharp-mask.js',
    'methods/deblurring.js',
    'workers/super-resolution-client.js',
    'methods/super-resolution.js',
    'workers/nafnet-deblur-client.js',
    'methods/nafnet-deblur.js',
    'engine.js',
  ]) {
    assert.ok(fs.existsSync(path.join(root, 'core', file)), file);
  }
});
test('index.html references LumaTrace branding and core scripts', () => {
  const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
  assert.match(html, /LumaTrace/);
  assert.doesNotMatch(html, /aeroenhance/i);
  assert.match(html, /core\/analysis\.js/);
  assert.match(html, /core\/adapters\/opencv-adapter\.js/);
  assert.match(html, /core\/methods\/clahe\.js/);
  assert.match(html, /core\/methods\/median-blur\.js/);
  assert.match(html, /Зменшення шуму \(Denoising\)/);
  assert.match(html, /Підвищення різкості \(Deblurring \/ Sharpening\)/);
  assert.match(html, /core\/methods\/unsharp-mask\.js/);
  assert.match(html, /core\/engine\.js/);
  assert.match(html, /core\/quality\/metric-utils\.js/);
  assert.match(html, /core\/quality\/quality-metrics\.js/);
  assert.match(html, /core\/quality\/enhancement-analysis\.js/);
  assert.match(html, /Показники якості/);
  assert.match(html, /Автоматичний аналіз результату/);
  assert.match(html, /id="quality-metrics-table"/);
  assert.match(html, /value="lumatrace-result"/);
});
test('README exists and names the project', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /LumaTrace/);
});
test('npm start uses local Node dev server', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.start, 'node scripts/dev-server.mjs');
  assert.doesNotMatch(pkg.scripts.start, /npx.*serve/);
});

console.log('\nImage upload / validation');
test('accepts PNG / JPEG / WEBP mime types', () => {
  assert.equal(imageIo.validateImageFile({ type: 'image/png', name: 'a.png' }).ok, true);
  assert.equal(imageIo.validateImageFile({ type: 'image/jpeg', name: 'a.jpg' }).ok, true);
  assert.equal(imageIo.validateImageFile({ type: 'image/webp', name: 'a.webp' }).ok, true);
});
test('rejects unsupported or invalid files', () => {
  assert.equal(imageIo.validateImageFile({ type: 'image/gif', name: 'a.gif' }).ok, false);
  assert.equal(imageIo.validateImageFile({ type: 'text/plain', name: 'a.txt' }).ok, false);
  assert.equal(imageIo.validateImageFile(null).ok, false);
});
test('accepts extension fallback when mime is empty', () => {
  assert.equal(imageIo.validateImageFile({ type: '', name: 'photo.JPEG' }).ok, true);
});
test('stripExtension removes file suffix', () => {
  assert.equal(imageIo.stripExtension('sunset.photo.png'), 'sunset.photo');
});

console.log('\nImage analysis');
test('computeMetrics on uniform dark pixels recommends brightness', () => {
  const data = new Uint8ClampedArray(4 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 20;
    data[i + 1] = 20;
    data[i + 2] = 20;
    data[i + 3] = 255;
  }
  const metrics = analysis.computeMetrics(data);
  assert.ok(metrics.brightness < 20);
  const rec = analysis.recommendMethod(metrics);
  assert.equal(rec.method, 'brightness');
});
test('computeMetrics on low-contrast gray recommends contrast', () => {
  const data = new Uint8ClampedArray(16);
  const vals = [120, 122, 121, 123];
  for (let i = 0; i < 4; i++) {
    data[i * 4] = vals[i];
    data[i * 4 + 1] = vals[i];
    data[i * 4 + 2] = vals[i];
    data[i * 4 + 3] = 255;
  }
  const metrics = analysis.computeMetrics(data);
  const rec = analysis.recommendMethod(metrics);
  assert.equal(rec.method, 'contrast');
});
test('desaturated mid-tone image recommends saturation', () => {
  const metrics = { mean: 140, sd: 50, satMean: 0.05 };
  assert.equal(analysis.recommendMethod(metrics).method, 'saturation');
});
test('balanced metrics recommend balanced mode', () => {
  const metrics = { mean: 140, sd: 55, satMean: 0.35 };
  assert.equal(analysis.recommendMethod(metrics).method, 'balanced');
});

console.log('\nEnhancement operations');
test('resolveEnhancementParams fills defaults per method', () => {
  const zero = { brightness: 0, contrast: 0, saturation: 0, sharpness: 0 };
  assert.equal(enhance.resolveEnhancementParams('contrast', zero).contrast, 25);
  assert.equal(enhance.resolveEnhancementParams('saturation', zero).saturation, 25);
  assert.equal(enhance.resolveEnhancementParams('sharp', zero).sharpness, 45);
  const balanced = enhance.resolveEnhancementParams('balanced', zero);
  assert.equal(balanced.brightness, 8);
  assert.equal(balanced.contrast, 12);
  assert.equal(balanced.saturation, 8);
});
test('resolveEnhancementParams keeps manual slider values', () => {
  const sliders = { brightness: 10, contrast: 20, saturation: 30, sharpness: 40 };
  const params = enhance.resolveEnhancementParams('brightness', sliders);
  assert.deepEqual(
    {
      brightness: params.brightness,
      contrast: params.contrast,
      saturation: params.saturation,
      sharpness: params.sharpness,
    },
    sliders
  );
});
test('sharpen preserves border pixels and alpha', () => {
  const width = 5;
  const height = 5;
  const src = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const v = x < 2 ? 40 : 160;
      src[i] = v;
      src[i + 1] = v;
      src[i + 2] = v;
      src[i + 3] = 200;
    }
  }
  const dst = new Uint8ClampedArray(src.length);
  enhance.applySharpenToBuffers(src, dst, width, height, 80);
  for (const [x, y] of [
    [0, 0],
    [4, 0],
    [0, 4],
    [4, 4],
    [2, 0],
    [0, 2],
  ]) {
    const i = (y * width + x) * 4;
    assert.equal(dst[i], src[i], `border RGB at ${x},${y}`);
    assert.equal(dst[i + 3], 200, `border alpha at ${x},${y}`);
  }
  const interior = (2 * width + 2) * 4;
  assert.notEqual(dst[interior], src[interior]);
  assert.equal(dst[interior + 3], 200);
});

console.log('\nComparison helpers / export');
test('export filenames use LumaTrace defaults and correct extensions', () => {
  assert.equal(exportApi.DEFAULT_EXPORT_NAME, 'lumatrace-result');
  assert.equal(exportApi.buildDownloadFilename('', 'image/png'), 'lumatrace-result.png');
  assert.equal(exportApi.buildDownloadFilename('demo', 'image/jpeg'), 'demo.jpg');
  assert.equal(exportApi.buildDownloadFilename('demo', 'image/webp'), 'demo.webp');
  assert.doesNotMatch(exportApi.buildDownloadFilename('x', 'image/png'), /aeroenhance/i);
});
test('extensionForMime maps formats', () => {
  assert.equal(exportApi.extensionForMime('image/png'), 'png');
  assert.equal(exportApi.extensionForMime('image/jpeg'), 'jpg');
  assert.equal(exportApi.extensionForMime('image/webp'), 'webp');
});

console.log('\nMethod registry');
test('builtin methods are registered and retrievable', () => {
  const engine = LT.createEnhancementEngine();
  const ids = engine.listMethods().map((m) => m.id).sort();
  assert.deepEqual(ids, [
    'ai-deblur-nafnet-gopro-w32',
    'ai-upscale-x4',
    'auto',
    'balanced',
    'basic-adjust',
    'bilateral-filter',
    'brightness',
    'clahe',
    'contrast',
    'gaussian-blur',
    'median-blur',
    'saturation',
    'sharp',
    'unsharp-mask',
  ]);
  assert.equal(engine.getMethod('sharp').category, 'detail');
  assert.equal(engine.getMethod('sharp').workerCapable, true);
  assert.ok(engine.registry.getParameters('brightness').amount);
  assert.equal(engine.getMethod('clahe').category, 'contrast enhancement');
  assert.ok(engine.registry.getParameters('clahe').clipLimit);
  assert.equal(engine.getMethod('median-blur').category, 'denoising');
  assert.equal(engine.getMethod('gaussian-blur').category, 'denoising');
  assert.equal(engine.getMethod('bilateral-filter').category, 'denoising');
  assert.equal(engine.getMethod('unsharp-mask').category, 'deblurring');
});

console.log('\nCLAHE parameter validation (no OpenCV runtime)');
test('CLAHE defaults and valid params are accepted', () => {
  const okDefault = LT.validateClaheParams({});
  assert.equal(okDefault.ok, true);
  assert.equal(okDefault.params.clipLimit, 2);
  assert.equal(okDefault.params.tileGridSize, 8);
  const ok = LT.validateClaheParams({ clipLimit: 3.5, tileGridSize: 4 });
  assert.equal(ok.ok, true);
  assert.equal(ok.params.clipLimit, 3.5);
  assert.equal(ok.params.tileGridSize, 4);
});
test('CLAHE rejects NaN, Infinity, zero, negative, and bad grid types', () => {
  assert.equal(LT.validateClaheParams({ clipLimit: NaN }).ok, false);
  assert.equal(LT.validateClaheParams({ clipLimit: Infinity }).ok, false);
  assert.equal(LT.validateClaheParams({ clipLimit: 0 }).ok, false);
  assert.equal(LT.validateClaheParams({ clipLimit: -1 }).ok, false);
  assert.equal(LT.validateClaheParams({ clipLimit: 41 }).ok, false);
  assert.equal(LT.validateClaheParams({ tileGridSize: 2.5 }).ok, false);
  assert.equal(LT.validateClaheParams({ tileGridSize: 0 }).ok, false);
  assert.equal(LT.validateClaheParams({ tileGridSize: -2 }).ok, false);
  assert.equal(LT.validateClaheParams({ tileGridSize: 1 }).ok, false);
  assert.equal(LT.validateClaheParams({ tileGridSize: 32 }).ok, false);
  assert.equal(LT.validateClaheParams({ tileGridSize: 'eight' }).ok, false);
});
test('CLAHE process fails clearly when OpenCV is not ready', () => {
  const engine = LT.createEnhancementEngine();
  const frame = LT.createFrameFromBuffer(8, 8, solidBuffer(8, 8, [40, 40, 40]));
  const result = engine.runMethod(frame, 'clahe', { clipLimit: 2, tileGridSize: 8 });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /OpenCV is not ready/i);
});
test('adapter grayscale detection and invalid frame checks', () => {
  const gray = solidBuffer(2, 2, [90, 90, 90]);
  const color = solidBuffer(2, 2, [10, 20, 30]);
  assert.equal(LT.isGrayscaleRgbaData(gray), true);
  assert.equal(LT.isGrayscaleRgbaData(color), false);
  assert.throws(() => LT.matFromFrame({}, null), /OpenCV Mat API is unavailable/);
  assert.throws(
    () => LT.matFromFrame({ Mat: function Mat() {} }, null),
    /Invalid ImageFrame/
  );
});
test('invalid and duplicate method registration are rejected', () => {
  const registry = LT.createRegistry();
  assert.throws(
    () => registry.register({ id: 'x' }),
    (err) => err.code === 'INVALID_METHOD'
  );
  registry.register({
    id: 'demo',
    name: 'Demo',
    description: 'd',
    category: 'test',
    parameters: {},
    defaults: {},
    validateParams: () => ({ ok: true, errors: [], params: {} }),
    process: (frame) => LT.cloneFrame(frame),
  });
  assert.throws(
    () =>
      registry.register({
        id: 'demo',
        name: 'Demo',
        description: 'd',
        category: 'test',
        parameters: {},
        defaults: {},
        validateParams: () => ({ ok: true, errors: [], params: {} }),
        process: (frame) => LT.cloneFrame(frame),
      }),
    (err) => err.code === 'DUPLICATE_METHOD'
  );
});
test('method parameter validation works', () => {
  const engine = LT.createEnhancementEngine();
  const ok = engine.registry.validateParams('sharp', { amount: 40 });
  assert.equal(ok.ok, true);
  assert.equal(ok.params.amount, 40);
  const bad = engine.registry.validateParams('sharp', { amount: 999 });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length > 0);
});
test('compatibility checks use method metadata', () => {
  const engine = LT.createEnhancementEngine();
  assert.equal(engine.registry.isCompatible('sharp', { width: 2, height: 2 }).ok, false);
  assert.equal(engine.registry.isCompatible('sharp', { width: 8, height: 8 }).ok, true);
  assert.equal(engine.registry.isCompatible('missing', { width: 8, height: 8 }).ok, false);
});

console.log('\nProcessing pipeline and results');
test('sequential pipeline execution and original preservation', () => {
  const registry = LT.createRegistry();
  const calls = [];
  registry.register({
    id: 'mark-a',
    name: 'A',
    description: 'a',
    category: 'test',
    parameters: { n: { type: 'number', min: 0, max: 10, default: 1 } },
    defaults: { n: 1 },
    validateParams(params) {
      return LT.validateNumericParams(this.parameters, params, this.defaults);
    },
    process(frame, params) {
      calls.push('a:' + params.n);
      const next = LT.cloneFrame(frame);
      next.data[0] = Math.min(255, next.data[0] + params.n);
      return next;
    },
  });
  registry.register({
    id: 'mark-b',
    name: 'B',
    description: 'b',
    category: 'test',
    parameters: { n: { type: 'number', min: 0, max: 10, default: 2 } },
    defaults: { n: 2 },
    validateParams(params) {
      return LT.validateNumericParams(this.parameters, params, this.defaults);
    },
    process(frame, params) {
      calls.push('b:' + params.n);
      const next = LT.cloneFrame(frame);
      next.data[1] = Math.min(255, next.data[1] + params.n);
      return next;
    },
  });

  const originalData = solidBuffer(4, 4, [10, 20, 30]);
  const original = LT.createFrameFromBuffer(4, 4, originalData);
  const originalCopy = new Uint8ClampedArray(original.data);

  const result = LT.runPipeline(
    original,
    [
      { methodId: 'mark-a', params: { n: 3 } },
      { methodId: 'mark-b', params: { n: 4 } },
    ],
    { registry }
  );

  assert.equal(result.ok, true);
  assert.deepEqual(calls, ['a:3', 'b:4']);
  assert.equal(result.image.data[0], 13);
  assert.equal(result.image.data[1], 24);
  assert.deepEqual(original.data, originalCopy);
  assert.equal(result.meta.stepCount, 2);
  assert.deepEqual(result.meta.methodIds, ['mark-a', 'mark-b']);
  assert.equal(result.errors.length, 0);
});
test('invalid pipeline steps are reported in standardized results', () => {
  const engine = LT.createEnhancementEngine();
  const frame = LT.createFrameFromBuffer(4, 4, solidBuffer(4, 4, [1, 2, 3]));
  const missing = engine.run(frame, [{ methodId: 'does-not-exist' }]);
  assert.equal(missing.ok, false);
  assert.equal(missing.errors[0].code, 'UNKNOWN_METHOD');
  const invalid = engine.run(frame, [{ params: {} }]);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.errors[0].code, 'INVALID_STEP');
  const badParams = engine.run(frame, [{ methodId: 'sharp', params: { amount: -5 } }]);
  assert.equal(badParams.ok, false);
  assert.equal(badParams.errors[0].code, 'INVALID_PARAMS');
});
test('processing errors are captured without throwing', () => {
  const registry = LT.createRegistry();
  registry.register({
    id: 'boom',
    name: 'Boom',
    description: 'fails',
    category: 'test',
    parameters: {},
    defaults: {},
    validateParams: () => ({ ok: true, errors: [], params: {} }),
    process() {
      throw new Error('intentional failure');
    },
  });
  const frame = LT.createFrameFromBuffer(4, 4, solidBuffer(4, 4, [1, 2, 3]));
  const result = LT.runPipeline(frame, [{ methodId: 'boom' }], { registry });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /intentional failure/);
  assert.equal(result.errors[0].code, 'PROCESS_FAILED');
  assert.equal(result.image, null);
});
test('builtin sharp method runs through the pipeline on buffer frames', () => {
  const engine = LT.createEnhancementEngine();
  const width = 5;
  const height = 5;
  const data = solidBuffer(width, height, [80, 80, 80]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= 2) {
        const i = (y * width + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = 160;
      }
    }
  }
  const frame = LT.createFrameFromBuffer(width, height, data);
  const before = new Uint8ClampedArray(frame.data);
  const result = engine.runMethod(frame, 'sharp', { amount: 80 });
  assert.equal(result.ok, true);
  assert.deepEqual(frame.data, before);
  assert.notEqual(result.image.data[(2 * width + 2) * 4], before[(2 * width + 2) * 4]);
});
test('UI preset planner maps methods onto basic-adjust steps', () => {
  const steps = LT.planUiEnhancementSteps(
    'contrast',
    { brightness: 0, contrast: 0, saturation: 0, sharpness: 0 },
    {}
  );
  assert.equal(steps.length, 1);
  assert.equal(steps[0].methodId, 'basic-adjust');
  assert.equal(steps[0].params.contrast, 25);
});
test('UI planner maps CLAHE onto the registered clahe method with params', () => {
  const defaults = LT.planUiEnhancementSteps('clahe', {}, {});
  assert.equal(defaults[0].methodId, 'clahe');
  assert.equal(defaults[0].params.clipLimit, 2);
  assert.equal(defaults[0].params.tileGridSize, 8);
  const custom = LT.planUiEnhancementSteps(
    'clahe',
    { clipLimit: 3.5, tileGridSize: 4, brightness: 10 },
    {}
  );
  assert.equal(custom[0].methodId, 'clahe');
  assert.equal(custom[0].params.clipLimit, 3.5);
  assert.equal(custom[0].params.tileGridSize, 4);
});
test('UI planner maps denoising methods with their parameters', () => {
  assert.equal(LT.planUiEnhancementSteps('median-blur', { kernelSize: 5 }, {})[0].methodId, 'median-blur');
  assert.equal(LT.planUiEnhancementSteps('median-blur', { kernelSize: 5 }, {})[0].params.kernelSize, 5);
  const g = LT.planUiEnhancementSteps('gaussian-blur', { kernelSize: 5, sigma: 1.2 }, {})[0];
  assert.equal(g.methodId, 'gaussian-blur');
  assert.equal(g.params.sigma, 1.2);
  const b = LT.planUiEnhancementSteps(
    'bilateral-filter',
    { diameter: 7, sigmaColor: 40, sigmaSpace: 40 },
    {}
  )[0];
  assert.equal(b.methodId, 'bilateral-filter');
  assert.equal(b.params.diameter, 7);
});
test('denoising parameter validation rejects invalid values', () => {
  assert.equal(LT.validateMedianParams({ kernelSize: 4 }).ok, false);
  assert.equal(LT.validateMedianParams({ kernelSize: 3 }).ok, true);
  assert.equal(LT.validateGaussianParams({ kernelSize: 3, sigma: NaN }).ok, false);
  assert.equal(LT.validateGaussianParams({ kernelSize: 3, sigma: 0.8 }).ok, true);
  assert.equal(LT.validateBilateralParams({ diameter: 0, sigmaColor: 50, sigmaSpace: 50 }).ok, false);
  assert.equal(LT.validateBilateralParams({}).ok, true);
});
test('Unsharp Mask planner and parameter validation', () => {
  const steps = LT.planUiEnhancementSteps('unsharp-mask', {}, {})[0];
  assert.equal(steps.methodId, 'unsharp-mask');
  assert.equal(steps.params.radius, 5);
  assert.equal(steps.params.amount, 1);
  assert.equal(steps.params.threshold, 2);
  assert.equal(LT.validateUnsharpParams({ radius: 4 }).ok, false);
  assert.equal(LT.validateUnsharpParams({ amount: 0 }).ok, false);
  assert.equal(LT.validateUnsharpParams({ threshold: 100 }).ok, false);
  assert.equal(LT.validateUnsharpParams({ radius: 5, amount: 1.5, threshold: 2 }).ok, true);
  assert.equal(LT.isOpenCvMethodId('unsharp-mask'), true);
});
test('index.html exposes CLAHE method and parameter controls', () => {
  const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
  assert.match(html, /data-method="clahe"/);
  assert.match(html, /CLAHE — адаптивне вирівнювання гістограми з обмеженням контрасту/);
  assert.match(html, /id="clip-limit"/);
  assert.match(html, /id="tile-grid-size"/);
  assert.match(html, /id="clahe-controls"/);
  assert.match(html, /id="basic-controls"/);
  assert.match(html, /data-method="median-blur"/);
  assert.match(html, /data-method="gaussian-blur"/);
  assert.match(html, /data-method="bilateral-filter"/);
  assert.match(html, /id="median-controls"/);
  assert.match(html, /id="gaussian-controls"/);
  assert.match(html, /id="bilateral-controls"/);
  assert.match(html, /data-method="unsharp-mask"/);
  assert.match(html, /id="unsharp-controls"/);
  assert.match(html, /data-method="ai-upscale-x4"/);
  assert.match(html, /id="ai-upscale-controls"/);
  assert.match(html, /id="cancel-ai-upscale"/);
  assert.match(html, /Надроздільна здатність \(Super Resolution\)/);
  assert.match(html, /AI Upscale ×4/);
  assert.match(html, /data-method="ai-deblur-nafnet-gopro-w32"/);
  assert.match(html, /id="ai-deblur-controls"/);
  assert.match(html, /id="cancel-ai-deblur"/);
  assert.match(html, /Відновлення зображень \(AI Restoration\)/);
  assert.match(html, /AI Deblurring/);
  assert.match(html, /Відновлює зображення з руховим розмиттям за допомогою нейронної мережі NAFNet\./);
  assert.match(html, /NAFNet-GoPro-width32/);
  assert.match(html, /1024\s*×\s*1024/);
  assert.match(html, /NAFNet/);
  assert.doesNotMatch(html, /data-method="wiener"/);
  assert.doesNotMatch(html, /data-method="ai-deblur"/);
});
test('worker compatibility report documents AI Upscale, NAFNet and deferred CSS-filter workers', () => {
  const report = LT.getWorkerCompatibilityReport();
  assert.equal(report.workerIntroduced, true);
  assert.match(report.reason, /AI Upscale/i);
  assert.match(report.reason, /NAFNet/i);
  assert.ok(report.methods.some((m) => m.id === 'ai-upscale-x4' && m.workerCapable && m.async));
  assert.ok(report.methods.some((m) => m.id === 'ai-deblur-nafnet-gopro-w32' && m.workerCapable && m.async));
  assert.ok(report.methods.some((m) => m.id === 'sharp' && m.workerCapable && !m.async));
  assert.ok(report.methods.some((m) => m.id === 'basic-adjust' && !m.workerCapable));
});

console.log('\nSuper-resolution adapter (Stage 4.2A, no model load)');
const SR = require(path.join(root, 'core', 'adapters', 'onnx-runtime-adapter.js'));
test('SR adapter pins the verified model and local runtime', () => {
  assert.equal(SR.SR_MODEL.sha256, '1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112');
  assert.equal(SR.SR_MODEL.scale, 4);
  assert.equal(SR.ORT_RUNTIME.version, '1.31.1');
  assert.match(SR.ORT_RUNTIME.moduleUrl, /^\/vendor\/onnxruntime\//);
  assert.match(SR.SR_MODEL.url, /^\/vendor\/models\//);
  assert.equal(SR.getSuperResolutionState().state, 'idle');
});
test('SR adapter validates NCHW float32 input', () => {
  const ok = new Float32Array(3 * 4 * 5).fill(0.5);
  assert.deepEqual(SR.validateSuperResolutionInput(ok, [1, 3, 4, 5]), { height: 4, width: 5 });
  assert.throws(() => SR.validateSuperResolutionInput(new Uint8Array(60), [1, 3, 4, 5]), /Float32Array/);
  assert.throws(() => SR.validateSuperResolutionInput(ok, [3, 4, 5]), /rank 4/);
  assert.throws(() => SR.validateSuperResolutionInput(ok, [1, 4, 3, 5]), /3 channels/);
  const nan = ok.slice();
  nan[1] = NaN;
  assert.throws(() => SR.validateSuperResolutionInput(nan, [1, 3, 4, 5]), /within \[0, 1\]/);
});
test('AI Upscale ×4 is registered and exposed as a separate UI method', () => {
  const engine = LT.createEnhancementEngine();
  assert.equal(engine.listMethods().filter((m) => /upscale|super-res/i.test(m.id)).length, 1);
  assert.equal(LT.METHOD_NAMES['ai-upscale-x4'], 'AI Upscale ×4');
  const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
  assert.match(html, /data-method="ai-upscale-x4"/);
  assert.match(html, /core\/methods\/super-resolution\.js/);
  assert.match(html, /core\/workers\/super-resolution-client\.js/);
  // Keep AI Upscale out of Auto / Balanced / OpenCV groups.
  const aiBlock = html.slice(
    html.indexOf('Надроздільна здатність (Super Resolution)'),
    html.indexOf('Відновлення зображень (AI Restoration)')
  );
  assert.match(aiBlock, /data-method="ai-upscale-x4"/);
  assert.doesNotMatch(aiBlock, /data-method="clahe"|data-method="balanced"|data-method="auto"/);
  assert.doesNotMatch(aiBlock, /data-method="ai-deblur-nafnet-gopro-w32"/);
  const appJs = fs.readFileSync(path.join(root, 'frontend', 'js', 'app.js'), 'utf8');
  assert.match(appJs, /runUiEnhancementAsync/);
  assert.match(appJs, /ai-upscale-x4/);
  assert.match(appJs, /cancelAiUpscale/);
  assert.match(appJs, /assessAiUpscaleInput/);
  assert.doesNotMatch(appJs, /runUiEnhancement\(\{[^}]*ai-upscale/);
  // Sync Auto/Balanced path must not gain AI Upscale.
  assert.match(appJs, /Auto never selects AI Upscale/);
});
test('AI Upscale UI size gate matches engine limits and soft warning threshold', () => {
  assert.equal(LT.AI_UPSCALE_LIMITS.maxInputPixels, 1024 * 1024);
  assert.equal(LT.AI_UPSCALE_LIMITS.maxInputSide, 2048);
  const appJs = fs.readFileSync(path.join(root, 'frontend', 'js', 'app.js'), 'utf8');
  assert.match(appJs, /AI_SOFT_WARN_PIXELS = 256 \* 1024/);
  assert.match(appJs, /maxInputPixels/);
  assert.match(appJs, /releaseSuperResolution/);
  assert.match(appJs, /AbortController/);
});
test('AI Deblurring is registered and exposed as a separate UI method', () => {
  const engine = LT.createEnhancementEngine();
  assert.equal(engine.getMethod('ai-deblur-nafnet-gopro-w32').name, 'AI Deblurring');
  assert.equal(LT.METHOD_NAMES['ai-deblur-nafnet-gopro-w32'], 'AI Deblurring');
  const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
  assert.match(html, /core\/workers\/nafnet-deblur-client\.js/);
  assert.match(html, /core\/methods\/nafnet-deblur\.js/);
  const deblurBlock = html.slice(html.indexOf('Відновлення зображень (AI Restoration)'));
  assert.match(deblurBlock, /data-method="ai-deblur-nafnet-gopro-w32"/);
  assert.match(deblurBlock, /id="ai-deblur-controls"/);
  assert.match(deblurBlock, /id="cancel-ai-deblur"/);
  assert.match(deblurBlock, /NAFNet-GoPro-width32/);
  assert.match(deblurBlock, /Відновлює зображення з руховим розмиттям за допомогою нейронної мережі NAFNet\./);
  assert.doesNotMatch(deblurBlock, /data-method="ai-upscale-x4"/);
  assert.doesNotMatch(deblurBlock, /data-method="clahe"|data-method="balanced"|data-method="auto"/);
  const appJs = fs.readFileSync(path.join(root, 'frontend', 'js', 'app.js'), 'utf8');
  assert.match(appJs, /ai-deblur-nafnet-gopro-w32/);
  assert.match(appJs, /applyAiDeblur/);
  assert.match(appJs, /cancelAiDeblur/);
  assert.match(appJs, /assessAiDeblurInput/);
  assert.match(appJs, /aiDeblurAbortController/);
  assert.match(appJs, /NAFNET_QUALITY_REJECTED/);
  assert.match(appJs, /не змогла безпечно відновити цю фотографію/);
  assert.match(appJs, /інший тип розмиття/);
  assert.match(appJs, /недостатні ознаки рухового розмиття/);
  assert.match(appJs, /Оригінал: /);
  assert.match(appJs, /Очікувана обробка: /);
  assert.match(appJs, /formatDurationMs/);
  assert.doesNotMatch(appJs, /runUiEnhancement\(\{[^}]*ai-deblur/);
  assert.match(appJs, /Auto never selects AI Upscale or AI Deblurring/);
  assert.match(appJs, /releaseNafnetDeblur/);
});
test('AI Deblurring UI size gate matches engine 1024×1024 limits and warn tiers', () => {
  assert.equal(LT.NAFNET_DEBLUR_LIMITS.maxInputSide, 1024);
  assert.equal(LT.NAFNET_DEBLUR_LIMITS.maxInputPixels, 1024 * 1024);
  const NA = require(path.join(root, 'core', 'adapters', 'nafnet-deblur-adapter.js'));
  assert.equal(NA.NAFNET_HARD_MAX_INPUT_PIXELS, 1024 * 1024);
  assert.equal(NA.NAFNET_HARD_MAX_INPUT_SIDE, 1024);
  const HOST = require(path.join(root, 'core', 'workers', 'nafnet-worker-core.js'));
  const frame = { width: 1024, height: 1024, buffer: new ArrayBuffer(1024 * 1024 * 4) };
  assert.equal(HOST.validateNafnetWorkerMessage({ type: 'DEBLUR', requestId: 'lim', frame, options: { maxInputPixels: 1024 * 1024 } }).type, 'DEBLUR');
  assert.throws(
    () =>
      HOST.validateNafnetWorkerMessage({
        type: 'DEBLUR',
        requestId: 'lim2',
        frame: { width: 1025, height: 64, buffer: new ArrayBuffer(1025 * 64 * 4) },
        options: {},
      }),
    (e) => e.code === 'INPUT_TOO_LARGE'
  );
  const appJs = fs.readFileSync(path.join(root, 'frontend', 'js', 'app.js'), 'utf8');
  assert.match(appJs, /AI_DEBLUR_WARN_NORMAL_SIDE = 384/);
  assert.match(appJs, /AI_DEBLUR_WARN_SLOW_SIDE = 512/);
  assert.match(appJs, /AI_DEBLUR_WARN_VERY_SLOW_SIDE = 768/);
  assert.match(appJs, /assessAiDeblurInput/);
  assert.match(appJs, /aiDeblurTimeWarn/);
  assert.match(appJs, /maxInputSide: limits.maxInputSide \|\| 1024/);
  assert.match(appJs, /діапазон 384–512/);
  assert.match(appJs, /діапазон 512–768/);
  assert.match(appJs, /діапазон 768–1024/);
});
const SRA = require(path.join(root, 'core', 'adapters', 'super-resolution-adapter.js'));
test('SR frame adapter converts RGBA ↔ NCHW RGB with /255 and clamped rounding', () => {
  const t = SRA.srRgbaToRgbTensor(new Uint8ClampedArray([255, 0, 51, 255, 0, 102, 0, 255]), 2, 1);
  assert.deepEqual(Array.from(t.data), [1, 0, 0, 102 / 255, 51 / 255, 0].map(Math.fround));
  assert.equal(t.opaque, true);
  assert.equal(t.grayscale, false);
  const back = SRA.srRgbTensorToRgba(new Float32Array([-0.2, 1, 1.5, 0.4, 0.2, NaN]), 2, 1);
  assert.deepEqual(Array.from(back.data), [0, 255, 51, 255, 255, 102, 0, 255]);
  assert.deepEqual(back.clamped, { below: 1, above: 1, nonFinite: 1 });
});
test('SR frame adapter upscales alpha bilinearly and keeps uniform alpha exact', () => {
  const src = new Uint8ClampedArray(3 * 2 * 4).fill(77);
  const dst = new Uint8ClampedArray(12 * 8 * 4);
  SRA.srUpscaleAlphaInto(src, 3, 2, dst, 4);
  for (let i = 3; i < dst.length; i += 4) assert.equal(dst[i], 77);
});
await testAsync('SR frame adapter returns error results for invalid frames without loading the model', async () => {
  SR.resetSuperResolutionForTests();
  const bad = await SRA.upscaleImageFrameX4({ kind: 'buffer', width: 4, height: 4, data: new Uint8ClampedArray(10) });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors[0].code, 'INVALID_INPUT');
  const big = LT.createFrameFromBuffer(300, 300, new Uint8ClampedArray(300 * 300 * 4));
  assert.equal((await SRA.upscaleImageFrameX4(big)).errors[0].code, 'INPUT_TOO_LARGE');
  const main = LT.createFrameFromBuffer(80, 80, new Uint8ClampedArray(80 * 80 * 4));
  assert.equal((await SRA.upscaleImageFrameX4(main, { assumeMainThread: true })).errors[0].code, 'MAIN_THREAD_LIMIT');
  assert.equal(SR.getSuperResolutionState().runtimeLoaded, false);
});
const SRW = require(path.join(root, 'core', 'workers', 'super-resolution-worker-core.js'));
const SRC = require(path.join(root, 'core', 'workers', 'super-resolution-client.js'));
test('SR worker protocol rejects CDN assets, bad ids and malformed frames', () => {
  const policy = { origin: 'http://localhost:4173', allowFileUrls: false };
  assert.throws(
    () => SRW.validateSrWorkerMessage({ type: 'INIT', requestId: 'a', config: { modelUrl: 'https://cdn.example/m.onnx' } }, policy),
    (e) => e.code === 'INVALID_CONFIG'
  );
  assert.throws(() => SRW.validateSrWorkerMessage({ type: 'INIT', requestId: 'no spaces' }, policy), (e) => e.code === 'INVALID_MESSAGE');
  assert.throws(
    () => SRW.validateSrWorkerMessage({ type: 'UPSCALE', requestId: 'b', frame: { width: 2, height: 2, buffer: new ArrayBuffer(3) } }, policy),
    (e) => e.code === 'INVALID_INPUT'
  );
  const ok = SRW.validateSrWorkerMessage({ type: 'INIT', requestId: 'c', config: { modelUrl: '/vendor/models/x.onnx' } }, policy);
  assert.equal(ok.type, 'INIT');
});
function fakeSrWorkerFactory(spawned) {
  return (handlers) => {
    const w = { handlers, posted: [], terminated: false };
    w.postMessage = (m) => {
      w.posted.push(m);
      if (m.type === 'INIT') setTimeout(() => handlers.onMessage({ type: 'SUCCESS', requestId: m.requestId, kind: 'INIT', info: {} }), 0);
    };
    w.terminate = () => {
      w.terminated = true;
    };
    spawned.push(w);
    return w;
  };
}
const fakeSrSuccess = (requestId) => ({
  type: 'SUCCESS',
  requestId,
  kind: 'UPSCALE',
  result: { ok: true, image: { width: 8, height: 8, buffer: new ArrayBuffer(256) }, steps: [], errors: [], meta: {} },
});
await testAsync('SR worker client hard cancel terminates and ignores stale worker messages', async () => {
  const spawned = [];
  const client = SRC.createSuperResolutionWorkerClient({ createWorker: fakeSrWorkerFactory(spawned) });
  const frame = LT.createFrameFromBuffer(2, 2, new Uint8ClampedArray(16));
  const task = client.upscale(frame, { tileSize: 64, tileOverlap: 32 });
  const upscaleMsg = spawned[0].posted.find((m) => m.type === 'UPSCALE');
  assert.ok(upscaleMsg && upscaleMsg.frame.buffer.byteLength === 16);
  assert.deepEqual(upscaleMsg.options, { tileSize: 64, tileOverlap: 32 });
  assert.equal(frame.data.byteLength, 16);
  assert.equal(task.cancel({ hard: true }), true);
  await assert.rejects(task.promise, (e) => e.code === 'CANCELLED');
  assert.equal(spawned[0].terminated, true);
  let settled = false;
  const next = client.upscale(frame);
  next.promise.then(() => (settled = true), () => (settled = true));
  spawned[0].handlers.onMessage(fakeSrSuccess(next.requestId));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(settled, false);
  assert.equal(spawned.length, 2);
  client.dispose();
  await assert.rejects(next.promise, (e) => e.code === 'CLIENT_DISPOSED');
});
await testAsync('SR worker client cancels cooperatively, drains, never resolves the cancelled request', async () => {
  const spawned = [];
  const client = SRC.createSuperResolutionWorkerClient({ createWorker: fakeSrWorkerFactory(spawned), cancelGraceMs: 1000 });
  const frame = LT.createFrameFromBuffer(2, 2, new Uint8ClampedArray(16));
  const a = client.upscale(frame);
  const b = client.upscale(frame);
  assert.equal(a.cancel(), true);
  await assert.rejects(a.promise, (e) => e.code === 'CANCELLED');
  const w = spawned[0];
  assert.equal(w.terminated, false);
  assert.ok(w.posted.some((m) => m.type === 'CANCEL' && m.requestId === a.requestId));
  assert.equal(client.getState().drainingRequestId, a.requestId);
  assert.equal(w.posted.filter((m) => m.type === 'UPSCALE').length, 1, 'next request must wait for the drain');
  w.handlers.onMessage(fakeSrSuccess(a.requestId));
  const bMsg = w.posted.find((m) => m.type === 'UPSCALE' && m.requestId === b.requestId);
  assert.ok(bMsg, 'queued request starts after the cancelled one is acknowledged');
  w.handlers.onMessage(fakeSrSuccess(b.requestId));
  assert.equal((await b.promise).image.width, 8);
  const st = client.getState();
  assert.equal(st.drainingRequestId, null);
  assert.equal(st.stats.cooperativeCancels, 1);
  assert.equal(st.stats.workersCreated, 1);
  client.dispose();
});
await testAsync('SR worker client terminates the worker when a cooperative cancel exceeds the grace period', async () => {
  const spawned = [];
  const client = SRC.createSuperResolutionWorkerClient({ createWorker: fakeSrWorkerFactory(spawned), cancelGraceMs: 20 });
  const frame = LT.createFrameFromBuffer(2, 2, new Uint8ClampedArray(16));
  const a = client.upscale(frame);
  a.cancel();
  await assert.rejects(a.promise, (e) => e.code === 'CANCELLED');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(spawned[0].terminated, true);
  const st = client.getState();
  assert.equal(st.drainingRequestId, null);
  assert.equal(st.stats.cancelFallbacks, 1);
  client.dispose();
});

const SRT = require(path.join(root, 'core', 'adapters', 'super-resolution-tiling.js'));
test('SR tile plan partitions every size exactly with clamped halos', () => {
  const sizes = [[1, 1], [3, 5], [255, 256], [256, 256], [257, 257], [513, 7], [300, 120], [1000, 3], [2048, 512]];
  for (const [w, h] of sizes) {
    for (const [tile, overlap] of [[256, SRT.SR_TILE_OVERLAP], [64, 32], [32, 0]]) {
      const plan = SRT.planSuperResolutionTiles(w, h, tile, overlap);
      assert.equal(plan.tiles.length, Math.ceil(w / tile) * Math.ceil(h / tile));
      let area = 0;
      for (const t of plan.tiles) {
        area += t.core.w * t.core.h;
        assert.ok(t.input.x >= 0 && t.input.y >= 0 && t.input.x + t.input.w <= w && t.input.y + t.input.h <= h);
        assert.ok(t.input.w <= tile + 2 * overlap && t.input.h <= tile + 2 * overlap);
        assert.equal(t.input.x + t.crop.x, t.core.x);
        assert.equal(t.input.y + t.crop.y, t.core.y);
        assert.equal(t.crop.x, Math.min(overlap, t.core.x));
      }
      assert.equal(area, w * h);
      if (w * h <= 300 * 120) {
        const cov = SRT.computeSuperResolutionTileCoverage(plan, w, h);
        assert.deepEqual([cov.missing, cov.duplicated, cov.outputPixels], [0, 0, w * h * 16], `${w}x${h} t${tile} o${overlap}`);
      }
    }
  }
  const single = SRT.planSuperResolutionTiles(100, 60, 256, 48).tiles;
  assert.equal(single.length, 1);
  assert.deepEqual(single[0].input, { x: 0, y: 0, w: 100, h: 60 });
});
test('SR tile plan and memory estimate enforce option ranges and conservative limits', () => {
  assert.throws(() => SRT.planSuperResolutionTiles(10, 10, 16, 0), (e) => e.code === 'INVALID_INPUT');
  assert.throws(() => SRT.planSuperResolutionTiles(10, 10, 257, 0), (e) => e.code === 'INVALID_INPUT');
  assert.throws(() => SRT.planSuperResolutionTiles(10, 10, 64, 97), (e) => e.code === 'INVALID_INPUT');
  assert.throws(() => SRT.planSuperResolutionTiles(0, 10, 64, 8), (e) => e.code === 'INVALID_INPUT');
  const plan = SRT.planSuperResolutionTiles(1024, 1024, 256, SRT.SR_TILE_OVERLAP);
  const mem = SRT.estimateTiledSuperResolutionMemory(1024, 1024, plan);
  assert.equal(mem.outputRgbaBytes, 64 * 1024 * 1024);
  assert.ok(mem.totalBytes <= SRT.SR_TILED_MAX_ESTIMATED_BYTES, `${mem.totalBytes}`);
  assert.equal(SRT.SR_TILED_MAX_INPUT_PIXELS, 1024 * 1024);
});
await testAsync('SR tiled upscale rejects invalid options and oversize input without loading the model', async () => {
  SR.resetSuperResolutionForTests();
  const f = (w, h) => LT.createFrameFromBuffer(w, h, new Uint8ClampedArray(w * h * 4));
  assert.equal((await SRT.upscaleImageFrameX4Tiled(f(4, 4), { tileSize: 8 })).errors[0].code, 'INVALID_INPUT');
  assert.equal((await SRT.upscaleImageFrameX4Tiled(f(4, 4), { overlap: -1 })).errors[0].code, 'INVALID_INPUT');
  assert.equal((await SRT.upscaleImageFrameX4Tiled(f(2049, 1))).errors[0].code, 'INPUT_TOO_LARGE');
  assert.equal((await SRT.upscaleImageFrameX4Tiled(f(1025, 1024))).errors[0].code, 'INPUT_TOO_LARGE');
  assert.equal((await SRT.upscaleImageFrameX4Tiled(f(100, 100), { maxInputPixels: 5000 })).errors[0].code, 'INPUT_TOO_LARGE');
  assert.equal((await SRT.upscaleImageFrameX4Tiled(f(512, 512), { maxEstimatedBytes: 1024 })).errors[0].code, 'INPUT_TOO_LARGE');
  const ac = new AbortController();
  ac.abort();
  const aborted = await SRT.upscaleImageFrameX4Tiled(f(4, 4), { signal: ac.signal });
  assert.equal(aborted.errors[0].code, 'CANCELLED');
  assert.equal(SR.getSuperResolutionState().runtimeLoaded, false);
});
console.log('\nAI Upscale ×4 engine method (fake worker client, no model load)');
function codeError(code, message, extra) {
  return Object.assign(new Error(message || code), { code }, extra || {});
}
function fakeWorkerMeta(frame, overrides) {
  return Object.assign(
    {
      modelId: 'realesr-general-x4v3',
      modelSha256: SR.SR_MODEL.sha256,
      executionProvider: 'wasm',
      durationMs: 12,
      output: { width: frame.width * 4, height: frame.height * 4 },
      tiling: { tileSize: 256, overlap: 32, overlapConvention: 'halo-per-side', totalTiles: 1, cols: 1, rows: 1, completedTiles: 1 },
      timings: { inferenceMs: 10 },
      alpha: 'opaque',
      grayscale: false,
      worker: { sessionLoads: 1, requestsProcessed: 1, requestsFailed: 0 },
    },
    overrides || {}
  );
}
function fakeSrClient(behaviour) {
  const calls = [];
  let disposed = false;
  const run = behaviour || ((call) => {
    call.opts.onProgress({ requestId: call.id, stage: 'inference', totalTiles: 1, completedTiles: 0, currentTile: 1, percent: 0 });
    call.opts.onProgress({ requestId: call.id, stage: 'tile-complete', totalTiles: 1, completedTiles: 1, currentTile: 1, percent: 100 });
    const f = call.frame;
    return { ok: true, image: LT.createFrameFromBuffer(f.width * 4, f.height * 4, new Uint8ClampedArray(f.width * f.height * 64)), steps: [], errors: [], meta: fakeWorkerMeta(f) };
  });
  return {
    calls,
    upscale(frame, opts) {
      const call = { frame, opts, id: 'sr-fake-upscale-' + (calls.length + 1) };
      calls.push(call);
      const promise = (async () => {
        if (opts.signal && opts.signal.aborted) throw codeError('CANCELLED');
        return run(call);
      })();
      return { requestId: call.id, promise, cancel: () => true };
    },
    getState: () => ({ disposed }),
    dispose: () => {
      disposed = true;
    },
  };
}
const srEngine = (client) => LT.createEnhancementEngine({ superResolution: { client } });
const srFrame = (w, h) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 1) data[i] = (i * 7) & 255;
  return LT.createFrameFromBuffer(w, h, data);
};

test('AI Upscale ×4 is registered with the requested identity, limits and flags', () => {
  const m = LT.createEnhancementEngine().getMethod('ai-upscale-x4');
  assert.equal(m.name, 'AI Upscale ×4');
  assert.equal(m.category, 'Super Resolution');
  assert.equal(m.description, 'Neural image upscaling using Real-ESRGAN general-x4v3.');
  assert.equal(m.workerCapable, true);
  assert.equal(m.async, true);
  assert.equal(m.sourceOnly, true);
  assert.deepEqual(m.defaults, { scale: 4 });
  assert.equal(LT.AI_UPSCALE_LIMITS.maxInputPixels, SRT.SR_TILED_MAX_INPUT_PIXELS);
  assert.equal(LT.AI_UPSCALE_LIMITS.maxInputSide, SRT.SR_TILED_MAX_INPUT_SIDE);
  assert.equal(SRT.SR_TILE_OVERLAP, 32);
  assert.equal(SRT.SR_TILE_SIZE, 256);
});
test('AI Upscale ×4 validates parameters (scale fixed at 4, nothing else)', () => {
  const engine = LT.createEnhancementEngine();
  assert.deepEqual(engine.registry.validateParams('ai-upscale-x4', {}).params, { scale: 4 });
  assert.equal(engine.registry.validateParams('ai-upscale-x4', { scale: 4 }).ok, true);
  assert.equal(engine.registry.validateParams('ai-upscale-x4', { scale: 2 }).ok, false);
  assert.equal(engine.registry.validateParams('ai-upscale-x4', { tileSize: 64 }).ok, false);
  assert.equal(engine.isAsyncMethod('ai-upscale-x4'), true);
  assert.equal(engine.isAsyncMethod('clahe'), false);
});
test('Auto and Balanced plans are unchanged and never include AI Upscale', () => {
  for (const id of ['auto', 'balanced']) {
    const steps = LT.planUiEnhancementSteps(id, {}, { brightness: 50 });
    assert.equal(steps.length, 1);
    assert.equal(steps[0].methodId, 'basic-adjust');
  }
  assert.deepEqual(LT.planUiEnhancementSteps('ai-upscale-x4', {}, {}), [{ methodId: 'ai-upscale-x4', params: {}, uiMethod: 'ai-upscale-x4' }]);
});
await testAsync('AI Upscale runMethod: Promise<ProcessingResult>, exact ×4, metadata and normalized progress', async () => {
  const client = fakeSrClient();
  const engine = srEngine(client);
  const frame = srFrame(6, 5);
  const before = new Uint8ClampedArray(frame.data);
  const events = [];
  const pending = engine.runMethod(frame, 'ai-upscale-x4', {}, { onProgress: (e) => events.push(e) });
  assert.equal(typeof pending.then, 'function');
  const r = await pending;
  assert.equal(r.ok, true);
  assert.deepEqual([r.image.width, r.image.height], [24, 20]);
  const m = r.meta.methodMeta['ai-upscale-x4'];
  assert.deepEqual(m.original, { width: 6, height: 5 });
  assert.deepEqual(m.output, { width: 24, height: 20 });
  assert.equal(m.scale, 4);
  assert.equal(m.modelId, 'realesr-general-x4v3');
  assert.equal(m.modelSha256, SR.SR_MODEL.sha256);
  assert.equal(m.executionProvider, 'wasm');
  assert.deepEqual([m.tileCount, m.tileSize, m.overlap], [1, 256, 32]);
  assert.ok(m.durationMs >= 0 && m.requestId === 'sr-fake-upscale-1');
  assert.deepEqual(r.steps[0].meta, m);
  assert.deepEqual(events.map((e) => e.stage), ['inference', 'tile-complete', 'complete']);
  assert.ok(events.every((e) => e.methodId === 'ai-upscale-x4' && e.stepIndex === 0 && e.requestId === 'sr-fake-upscale-1'));
  assert.equal(events[2].percent, 100);
  assert.equal(client.calls[0].frame, frame, 'pipeline must not clone the source for AI Upscale');
  assert.equal(client.calls[0].opts.transferInput, false);
  assert.ok(frame.data.every((v, i) => v === before[i]));
});
test('synchronous methods still return a ProcessingResult synchronously', () => {
  const engine = srEngine(fakeSrClient());
  const r = engine.runMethod(srFrame(8, 8), 'sharp', { amount: 20 });
  assert.equal(typeof r.then, 'undefined');
  assert.equal(r.ok, true);
});
await testAsync('AI Upscale failures keep their codes and never yield an image', async () => {
  const timeout = srEngine(
    fakeSrClient((call) => ({ ok: false, image: null, steps: [], errors: [{ code: 'SR_TIMEOUT', message: 'tile budget' }], meta: fakeWorkerMeta(call.frame, { failedStage: 'inference' }) }))
  );
  const a = await timeout.runMethod(srFrame(4, 4), 'ai-upscale-x4');
  assert.deepEqual([a.ok, a.image, a.errors[0].code, a.errors[0].methodId], [false, null, 'SR_TIMEOUT', 'ai-upscale-x4']);
  assert.equal(a.meta.methodMeta['ai-upscale-x4'].failedStage, 'inference');
  const init = srEngine(fakeSrClient(() => { throw codeError('WORKER_INIT_FAILED', 'no model', { causeCode: 'MODEL_LOAD_FAILED' }); }));
  const b = await init.runMethod(srFrame(4, 4), 'ai-upscale-x4');
  assert.deepEqual([b.ok, b.image, b.errors[0].code], [false, null, 'WORKER_INIT_FAILED']);
  assert.equal(b.meta.methodMeta['ai-upscale-x4'].causeCode, 'MODEL_LOAD_FAILED');
  const bad = srEngine(fakeSrClient((call) => ({ ok: true, image: LT.createFrameFromBuffer(2, 2, new Uint8ClampedArray(16)), steps: [], errors: [], meta: fakeWorkerMeta(call.frame) })));
  assert.equal((await bad.runMethod(srFrame(4, 4), 'ai-upscale-x4')).errors[0].code, 'SR_INVALID_OUTPUT');
});
await testAsync('AI Upscale refuses oversize, cancelled and invalid requests before contacting the worker', async () => {
  const client = fakeSrClient();
  const engine = srEngine(client);
  const big = await engine.runMethod(LT.createFrameFromBuffer(2049, 1, new Uint8ClampedArray(2049 * 4)), 'ai-upscale-x4');
  assert.equal(big.errors[0].code, 'INPUT_TOO_LARGE');
  const ac = new AbortController();
  ac.abort();
  assert.equal((await engine.runMethod(srFrame(4, 4), 'ai-upscale-x4', {}, { signal: ac.signal })).errors[0].code, 'CANCELLED');
  assert.equal(engine.runMethod(srFrame(4, 4), 'ai-upscale-x4', { scale: 2 }).errors[0].code, 'INVALID_PARAMS');
  assert.equal((await engine.runMethod(srFrame(4, 4), 'ai-upscale-x4', {}, { superResolution: { tileSize: 64 } })).errors[0].code, 'INVALID_PARAMS');
  assert.equal(client.calls.length, 0);
});
await testAsync('AI Upscale must start from the source image; later sync steps continue asynchronously', async () => {
  const engine = srEngine(fakeSrClient());
  const late = engine.run(srFrame(8, 8), [{ methodId: 'sharp', params: { amount: 10 } }, { methodId: 'ai-upscale-x4' }]);
  assert.equal(late.ok, false);
  assert.equal(late.errors[0].code, 'INVALID_STEP');
  const chained = await engine.run(srFrame(8, 8), [{ methodId: 'ai-upscale-x4' }, { methodId: 'sharp', params: { amount: 10 } }]);
  assert.equal(chained.ok, true);
  assert.deepEqual(chained.meta.methodIds, ['ai-upscale-x4', 'sharp']);
  assert.deepEqual([chained.image.width, chained.image.height], [32, 32]);
});
await testAsync('AI Upscale never falls back to the main thread when Workers are unavailable', async () => {
  assert.equal(typeof globalThis.Worker, 'undefined');
  const r = await LT.createEnhancementEngine().runMethod(srFrame(4, 4), 'ai-upscale-x4');
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, 'WORKER_UNAVAILABLE');
  assert.equal(LT.createEnhancementEngine().getSuperResolutionProvider(), LT.getSharedSuperResolutionProvider());
});
await testAsync('runUiEnhancementAsync supersedes the previous request (stale results cannot win)', async () => {
  const releases = [];
  const client = fakeSrClient((call) => new Promise((resolve) => releases.push(() => resolve({ ok: true, image: LT.createFrameFromBuffer(call.frame.width * 4, call.frame.height * 4, new Uint8ClampedArray(call.frame.width * call.frame.height * 64)), steps: [], errors: [], meta: fakeWorkerMeta(call.frame) }))));
  const engine = srEngine(client);
  const first = engine.runUiEnhancementAsync({ frame: srFrame(4, 4), methodId: 'ai-upscale-x4' });
  await new Promise((r) => setTimeout(r, 0));
  const second = engine.runUiEnhancementAsync({ frame: srFrame(5, 5), methodId: 'ai-upscale-x4' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(client.calls[0].opts.signal.aborted, true, 'older request must be cancelled');
  releases[0]();
  releases[1]();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual([a.ok, a.image, a.errors[0].code], [false, null, 'SUPERSEDED']);
  assert.equal(b.ok, true);
  assert.equal(b.image.width, 20);
  assert.equal(b.meta.displayName, 'AI Upscale ×4');
});
await testAsync('releaseSuperResolution disposes a provider-owned client and recreates it on demand', async () => {
  const created = [];
  const engine = LT.createEnhancementEngine({ superResolution: { createClient: () => { const c = fakeSrClient(); created.push(c); return c; } } });
  assert.equal(created.length, 0, 'no worker client before first use');
  assert.equal((await engine.runMethod(srFrame(4, 4), 'ai-upscale-x4')).ok, true);
  assert.equal((await engine.runMethod(srFrame(4, 4), 'ai-upscale-x4')).ok, true);
  assert.equal(created.length, 1, 'one client (one model session) for repeated requests');
  engine.releaseSuperResolution();
  assert.equal(created[0].getState().disposed, true);
  assert.equal((await engine.runMethod(srFrame(4, 4), 'ai-upscale-x4')).ok, true);
  assert.equal(created.length, 2);
});
test('SR worker protocol validates tile options', () => {
  const frame = { width: 1, height: 1, buffer: new ArrayBuffer(4) };
  const msg = (options) => ({ type: 'UPSCALE', requestId: 'tq', frame, options });
  assert.equal(SRW.validateSrWorkerMessage(msg({ tileSize: 128, tileOverlap: 32 })).type, 'UPSCALE');
  for (const bad of [{ tileSize: 31 }, { tileSize: 257 }, { tileSize: 64.5 }, { tileOverlap: 97 }, { tileOverlap: '8' }]) {
    assert.throws(() => SRW.validateSrWorkerMessage(msg(bad)), (e) => e.code === 'INVALID_MESSAGE', JSON.stringify(bad));
  }
});
await testAsync('SR adapter rejects runtime without InferenceSession', async () => {
  SR.resetSuperResolutionForTests();
  await assert.rejects(SR.ensureOrtRuntime({ importer: async () => ({}) }), /InferenceSession/);
  assert.equal(SR.getSuperResolutionState().state, 'error');
  SR.resetSuperResolutionForTests();
});

console.log('\nAI Deblurring — NAFNet GoPro engine method (fake worker client, no model load)');
function fakeNafMeta(frame, overrides) {
  return Object.assign(
    {
      methodId: 'ai-deblur-nafnet-gopro-w32',
      modelId: 'nafnet-gopro-w32',
      modelSha256: '4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936',
      executionProviders: ['wasm'],
      durationMs: 18,
      originalSize: [frame.width, frame.height],
      outputSize: [frame.width, frame.height],
      preprocessMs: 1,
      inferenceMs: 15,
      postprocessMs: 2,
      padding: { padH: 0, padW: 0 },
      qualityGates: { decision: 'accept', gates: [] },
      clipping: { clipPct: 0, maxAbs: 1 },
      worker: { generation: 1 },
    },
    overrides || {}
  );
}
function fakeNafClient(behaviour) {
  const calls = [];
  let disposed = false;
  const run =
    behaviour ||
    ((call) => {
      if (call.opts.onProgress) {
        call.opts.onProgress({ requestId: call.id, stage: 'preprocess', percent: 5 });
        call.opts.onProgress({ requestId: call.id, stage: 'inference', percent: 15 });
      }
      const f = call.frame;
      return {
        ok: true,
        image: LT.createFrameFromBuffer(f.width, f.height, new Uint8ClampedArray(f.data)),
        steps: [],
        errors: [],
        meta: fakeNafMeta(f),
      };
    });
  return {
    calls,
    deblur(frame, opts) {
      const call = { frame, opts, id: 'naf-fake-deblur-' + (calls.length + 1) };
      calls.push(call);
      const promise = (async () => {
        if (opts.signal && opts.signal.aborted) throw codeError('CANCELLED');
        return run(call);
      })();
      return {
        requestId: call.id,
        promise,
        cancel: () => true,
        then: (onFulfilled, onRejected) => promise.then(onFulfilled, onRejected),
        catch: (onRejected) => promise.catch(onRejected),
        finally: (onFinally) => promise.finally(onFinally),
      };
    },
    getState: () => ({ disposed }),
    dispose: () => {
      disposed = true;
    },
  };
}
const nafEngine = (client) => LT.createEnhancementEngine({ nafnetDeblur: { client } });
const nafFrame = (w, h) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 1) data[i] = (i * 11) & 255;
  return LT.createFrameFromBuffer(w, h, data);
};

test('AI Deblurring NAFNet is registered with the requested identity, limits and flags', () => {
  const m = LT.createEnhancementEngine().getMethod('ai-deblur-nafnet-gopro-w32');
  assert.equal(m.name, 'AI Deblurring');
  assert.equal(m.category, 'deblurring');
  assert.equal(m.workerCapable, true);
  assert.equal(m.async, true);
  assert.equal(m.sourceOnly, true);
  assert.equal(m.preservesInput, true);
  assert.deepEqual(m.defaults, {});
  assert.equal(m.limits.maxInputSide, 1024);
  assert.equal(m.limits.maxInputPixels, 1024 * 1024);
  assert.equal(LT.NAFNET_DEBLUR_METHOD_ID, 'ai-deblur-nafnet-gopro-w32');
  assert.equal(LT.METHOD_NAMES['ai-deblur-nafnet-gopro-w32'], 'AI Deblurring');
});
test('AI Deblurring NAFNet validates empty params and rejects unknown keys', () => {
  const engine = LT.createEnhancementEngine();
  assert.deepEqual(engine.registry.validateParams('ai-deblur-nafnet-gopro-w32', {}).params, {});
  assert.equal(engine.registry.validateParams('ai-deblur-nafnet-gopro-w32', { strength: 1 }).ok, false);
  assert.equal(engine.isAsyncMethod('ai-deblur-nafnet-gopro-w32'), true);
});
test('AI Deblurring NAFNet isCompatible enforces 1024×1024 limits', () => {
  const engine = LT.createEnhancementEngine();
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 256, height: 256 }).ok, true);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 384, height: 384 }).ok, true);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 512, height: 512 }).ok, true);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 640, height: 640 }).ok, true);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 768, height: 768 }).ok, true);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 1024, height: 1024 }).ok, true);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 1024, height: 768 }).ok, true);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 255, height: 255 }).ok, true);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 1025, height: 1025 }).ok, false);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 1025, height: 100 }).ok, false);
  assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: 2048, height: 1 }).ok, false);
});
test('Auto and Balanced plans never include NAFNet; dedicated plan is sourceOnly', () => {
  for (const id of ['auto', 'balanced']) {
    const steps = LT.planUiEnhancementSteps(id, {}, { brightness: 50 });
    assert.equal(steps.length, 1);
    assert.equal(steps[0].methodId, 'basic-adjust');
    assert.notEqual(steps[0].methodId, 'ai-deblur-nafnet-gopro-w32');
  }
  assert.deepEqual(LT.planUiEnhancementSteps('ai-deblur-nafnet-gopro-w32', {}, {}), [
    { methodId: 'ai-deblur-nafnet-gopro-w32', params: {}, uiMethod: 'ai-deblur-nafnet-gopro-w32' },
  ]);
});
await testAsync('AI Deblurring runMethod: same-size frame, metadata, progress, source immutable', async () => {
  const client = fakeNafClient();
  const engine = nafEngine(client);
  const frame = nafFrame(16, 12);
  const before = new Uint8ClampedArray(frame.data);
  const events = [];
  const pending = engine.runMethod(frame, 'ai-deblur-nafnet-gopro-w32', {}, { onProgress: (e) => events.push(e) });
  assert.equal(typeof pending.then, 'function');
  const r = await pending;
  assert.equal(r.ok, true);
  assert.deepEqual([r.image.width, r.image.height], [16, 12]);
  const m = r.meta.methodMeta['ai-deblur-nafnet-gopro-w32'];
  assert.deepEqual(m.original, { width: 16, height: 12 });
  assert.deepEqual(m.output, { width: 16, height: 12 });
  assert.equal(m.modelId, 'nafnet-gopro-w32');
  assert.equal(m.executionProvider, 'wasm');
  assert.ok(m.qualityGates && m.clipping);
  assert.ok(m.requestId === 'naf-fake-deblur-1');
  assert.deepEqual(events.map((e) => e.stage), ['preprocess', 'inference', 'complete']);
  assert.ok(events.every((e) => e.methodId === 'ai-deblur-nafnet-gopro-w32' && e.stepIndex === 0));
  assert.equal(events[2].percent, 100);
  assert.equal(client.calls[0].frame, frame, 'pipeline must not clone the source for NAFNet');
  assert.equal(client.calls[0].opts.transferInput, false);
  assert.ok(frame.data.every((v, i) => v === before[i]));
  assert.notEqual(r.image.data.buffer, frame.data.buffer);
});
await testAsync('AI Deblurring quality reject and worker failure never publish an image', async () => {
  const reject = nafEngine(
    fakeNafClient((call) => ({
      ok: false,
      image: null,
      steps: [],
      errors: [{ code: 'NAFNET_QUALITY_REJECTED', message: 'gate B' }],
      meta: fakeNafMeta(call.frame, { outputSize: null, qualityGates: { decision: 'reject' }, clipping: { clipPct: 40 } }),
    }))
  );
  const a = await reject.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32');
  assert.deepEqual([a.ok, a.image, a.errors[0].code, a.errors[0].methodId], [false, null, 'NAFNET_QUALITY_REJECTED', 'ai-deblur-nafnet-gopro-w32']);
  assert.equal(a.meta.methodMeta['ai-deblur-nafnet-gopro-w32'].qualityGates.decision, 'reject');
  const boom = nafEngine(fakeNafClient(() => { throw codeError('WORKER_CRASHED', 'boom'); }));
  const b = await boom.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32');
  assert.deepEqual([b.ok, b.image, b.errors[0].code], [false, null, 'WORKER_CRASHED']);
  const bad = nafEngine(
    fakeNafClient((call) => ({
      ok: true,
      image: LT.createFrameFromBuffer(2, 2, new Uint8ClampedArray(16)),
      steps: [],
      errors: [],
      meta: fakeNafMeta(call.frame),
    }))
  );
  assert.equal((await bad.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32')).errors[0].code, 'NAFNET_INVALID_OUTPUT');
});
await testAsync('AI Deblurring refuses oversize, cancelled and invalid requests before contacting the worker', async () => {
  const client = fakeNafClient();
  const engine = nafEngine(client);
  const big = await engine.runMethod(
    LT.createFrameFromBuffer(1025, 1025, new Uint8ClampedArray(1025 * 1025 * 4)),
    'ai-deblur-nafnet-gopro-w32'
  );
  assert.equal(big.errors[0].code, 'INCOMPATIBLE');
  const wide = await engine.runMethod(
    LT.createFrameFromBuffer(1025, 100, new Uint8ClampedArray(1025 * 100 * 4)),
    'ai-deblur-nafnet-gopro-w32'
  );
  assert.equal(wide.errors[0].code, 'INCOMPATIBLE');
  // Allowed mid sizes must reach the worker (compatibility OK).
  for (const [w, h] of [
    [384, 384],
    [512, 512],
    [640, 640],
    [768, 768],
    [1024, 768],
    [1024, 1024],
  ]) {
    assert.equal(engine.registry.isCompatible('ai-deblur-nafnet-gopro-w32', { width: w, height: h }).ok, true);
  }
  const ac = new AbortController();
  ac.abort();
  assert.equal((await engine.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32', {}, { signal: ac.signal })).errors[0].code, 'CANCELLED');
  assert.equal(engine.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32', { foo: 1 }).errors[0].code, 'INVALID_PARAMS');
  assert.equal((await engine.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32', {}, { nafnetDeblur: { tileSize: 64 } })).errors[0].code, 'INVALID_PARAMS');
  assert.equal(client.calls.length, 0);
});
await testAsync('AI Deblurring must start from the source image; Upscale provider stays isolated', async () => {
  const nafClient = fakeNafClient();
  const srClient = fakeSrClient();
  const engine = LT.createEnhancementEngine({
    nafnetDeblur: { client: nafClient },
    superResolution: { client: srClient },
  });
  const late = engine.run(nafFrame(8, 8), [{ methodId: 'sharp', params: { amount: 10 } }, { methodId: 'ai-deblur-nafnet-gopro-w32' }]);
  assert.equal(late.ok, false);
  assert.equal(late.errors[0].code, 'INVALID_STEP');
  const ok = await engine.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32');
  assert.equal(ok.ok, true);
  assert.equal(nafClient.calls.length, 1);
  assert.equal(srClient.calls.length, 0);
  assert.notEqual(engine.getNafnetDeblurProvider(), engine.getSuperResolutionProvider());
  const up = await engine.runMethod(nafFrame(4, 4), 'ai-upscale-x4');
  assert.equal(up.ok, true);
  assert.equal(srClient.calls.length, 1);
  assert.equal(nafClient.calls.length, 1);
});
await testAsync('AI Deblurring never falls back to the main thread when Workers are unavailable', async () => {
  assert.equal(typeof globalThis.Worker, 'undefined');
  const r = await LT.createEnhancementEngine({ registerSuperResolution: false }).runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32');
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, 'WORKER_UNAVAILABLE');
  assert.equal(LT.createEnhancementEngine().getNafnetDeblurProvider(), LT.getSharedNafnetDeblurProvider());
});
await testAsync('runUiEnhancementAsync supersedes stale NAFNet results', async () => {
  const releases = [];
  const client = fakeNafClient(
    (call) =>
      new Promise((resolve) =>
        releases.push(() =>
          resolve({
            ok: true,
            image: LT.createFrameFromBuffer(call.frame.width, call.frame.height, new Uint8ClampedArray(call.frame.data)),
            steps: [],
            errors: [],
            meta: fakeNafMeta(call.frame),
          })
        )
      )
  );
  const engine = nafEngine(client);
  const first = engine.runUiEnhancementAsync({ frame: nafFrame(8, 8), methodId: 'ai-deblur-nafnet-gopro-w32' });
  await new Promise((r) => setTimeout(r, 0));
  const second = engine.runUiEnhancementAsync({ frame: nafFrame(10, 10), methodId: 'ai-deblur-nafnet-gopro-w32' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(client.calls[0].opts.signal.aborted, true, 'older request must be cancelled');
  releases[0]();
  releases[1]();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual([a.ok, a.image, a.errors[0].code], [false, null, 'SUPERSEDED']);
  assert.equal(b.ok, true);
  assert.equal(b.image.width, 10);
  assert.equal(b.meta.displayName, 'AI Deblurring');
});
await testAsync('releaseNafnetDeblur disposes a provider-owned client and recreates it on demand', async () => {
  const created = [];
  const engine = LT.createEnhancementEngine({
    nafnetDeblur: {
      createClient: () => {
        const c = fakeNafClient();
        created.push(c);
        return c;
      },
    },
  });
  assert.equal(created.length, 0, 'no worker client before first use');
  assert.equal((await engine.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32')).ok, true);
  assert.equal((await engine.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32')).ok, true);
  assert.equal(created.length, 1, 'one client (one model session) for repeated requests');
  engine.releaseNafnetDeblur();
  assert.equal(created[0].getState().disposed, true);
  assert.equal((await engine.runMethod(nafFrame(8, 8), 'ai-deblur-nafnet-gopro-w32')).ok, true);
  assert.equal(created.length, 2);
});

console.log('\nLocal development server');
await testAsync('dev server serves frontend/core and blocks traversal', async () => {
  const { createDevServer, resolveSafePath } = await import(
    pathToFileURL(path.join(root, 'scripts', 'dev-server.mjs')).href
  ); // ESM import of local server helpers

  assert.equal(resolveSafePath('/frontend/index.html', root).endsWith('index.html'), true);
  assert.equal(resolveSafePath('/../secrets.txt', root), null);

  const server = createDevServer({ rootDir: root });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();

  try {
    const frontend = await fetchText(port, '/frontend/index.html');
    assert.equal(frontend.status, 200);
    assert.match(frontend.body, /LumaTrace/);
    assert.match(frontend.body, /core\/engine\.js/);

    const css = await fetchText(port, '/frontend/css/app.css');
    assert.equal(css.status, 200);
    assert.match(css.body, /--leaf/);

    const engineJs = await fetchText(port, '/core/engine.js');
    assert.equal(engineJs.status, 200);
    assert.match(engineJs.body, /createEnhancementEngine/);

    const blocked = await fetchText(port, '/../package.json');
    assert.ok(blocked.status === 403 || blocked.status === 404);

    const missing = await fetchText(port, '/no-such-file.xyz');
    assert.equal(missing.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

registerQualityMetricTests({ test, assert, LT });
registerEnhancementAnalysisTests({ test, assert, LT });

function fetchText(port, urlPath) {
  return new Promise((resolve, reject) => {
    http
      .get({ hostname: '127.0.0.1', port, path: urlPath }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      })
      .on('error', reject);
  });
}

console.log('\n----------------------------------------');
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) {
    console.log(`- ${f.name}: ${f.err.stack}`);
  }
  process.exit(1);
}
console.log('All tests passed.\n');
