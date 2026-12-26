/**
 * Stage 8.1 — reference-free quality-metrics tests.
 * Loaded from tests/run-tests.mjs so `npm test` covers this module.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function registerQualityMetricTests({ test, assert, LT }) {
  function frame(width, height, fill) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const rgba = fill(x, y, width, height);
        const i = (y * width + x) * 4;
        data[i] = rgba[0];
        data[i + 1] = rgba[1];
        data[i + 2] = rgba[2];
        data[i + 3] = rgba.length > 3 ? rgba[3] : 255;
      }
    }
    return LT.createFrameFromBuffer(width, height, data);
  }

  function solid(width, height, rgb, alpha) {
    const a = alpha == null ? 255 : alpha;
    return frame(width, height, () => [rgb[0], rgb[1], rgb[2], a]);
  }

  function assertClose(actual, expected, eps, label) {
    assert.ok(
      Number.isFinite(actual) && Math.abs(actual - expected) <= eps,
      (label || 'value') + ' expected ' + expected + ' ±' + eps + ', got ' + actual
    );
  }

  console.log('\nReference-free image quality metrics (Stage 8.1)');

  test('quality-metrics documentation exists', () => {
    const doc = fs.readFileSync(path.join(root, 'docs', 'quality-metrics.md'), 'utf8');
    assert.match(doc, /Tenengrad/);
    assert.match(doc, /Immerkaer/);
    assert.match(doc, /no universal/i);
    assert.match(doc, /AI Upscale/);
  });

  test('quality-metrics module is registered on LumaTrace', () => {
    assert.equal(typeof LT.computeImageQualityMetrics, 'function');
    assert.equal(typeof LT.compareImageQualityMetrics, 'function');
    assert.equal(LT.IMAGE_QUALITY_METRICS_VERSION, 1);
    assert.equal(LT.IMAGE_QUALITY_LUMA_WEIGHTS.r, 0.299);
    assert.equal(LT.IMAGE_QUALITY_CLIP_THRESHOLDS.nearBlackMax, 5);
    assert.equal(LT.IMAGE_QUALITY_CLIP_THRESHOLDS.nearWhiteMin, 250);
    assert.equal(typeof LT.lumaFromRgb, 'function');
    assert.equal(typeof LT.relativeChange, 'function');
  });

  test('invalid and empty frames fail safely without throwing', () => {
    const cases = [
      LT.computeImageQualityMetrics(null),
      LT.computeImageQualityMetrics(undefined),
      LT.computeImageQualityMetrics({}),
      LT.computeImageQualityMetrics({ kind: 'buffer', width: 0, height: 0, data: new Uint8ClampedArray(0) }),
      LT.computeImageQualityMetrics({ kind: 'buffer', width: 2, height: 2, data: new Uint8ClampedArray(4) }),
    ];
    for (const r of cases) {
      assert.equal(r.ok, false);
      assert.equal(r.code, 'INVALID_FRAME');
      assert.equal(r.metrics, null);
    }
    const cmp = LT.compareImageQualityMetrics(null, solid(4, 4, [10, 10, 10]));
    assert.equal(cmp.ok, false);
    assert.equal(cmp.code, 'INVALID_FRAME');
  });

  test('source buffer is not mutated', () => {
    const data = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = (i * 3) % 256;
      data[i + 1] = (i * 5) % 256;
      data[i + 2] = (i * 7) % 256;
      data[i + 3] = 255;
    }
    const snapshot = new Uint8ClampedArray(data);
    const f = LT.createFrameFromBuffer(8, 8, data);
    const r = LT.computeImageQualityMetrics(f);
    assert.equal(r.ok, true);
    assert.deepEqual(Array.from(data), Array.from(snapshot));
  });

  test('results are deterministic', () => {
    const f = frame(12, 10, (x, y) => [(x * 17 + y * 9) % 256, (x * 3) % 256, (y * 11) % 256, 255]);
    const a = LT.computeImageQualityMetrics(f);
    const b = LT.computeImageQualityMetrics(f);
    assert.equal(a.ok, true);
    assert.equal(a.metrics.sharpness.value, b.metrics.sharpness.value);
    assert.equal(a.metrics.noiseLevel.value, b.metrics.noiseLevel.value);
    assert.equal(a.metrics.contrast.rms.value, b.metrics.contrast.rms.value);
    assert.equal(a.metrics.clipping.nearBlackPct, b.metrics.clipping.nearBlackPct);
    assert.equal(JSON.stringify(a.metrics.dimensions), JSON.stringify(b.metrics.dimensions));
  });

  test('relative change handles zero and undefined cases', () => {
    assert.deepEqual(LT.relativeChange(0, 0), {
      absoluteDifference: 0,
      relativeChange: 0,
      direction: 'unchanged',
    });
    assert.deepEqual(LT.relativeChange(0, 4), {
      absoluteDifference: 4,
      relativeChange: null,
      direction: 'increased',
    });
    assert.equal(LT.relativeChange(10, 15).relativeChange, 0.5);
    assert.equal(LT.relativeChange(10, 5).direction, 'decreased');
    assert.equal(LT.relativeChange(NaN, 1).relativeChange, null);
    assert.equal(LT.relativeChange(NaN, 1).direction, 'undefined');
  });

  test('uniform gray image: zero sharpness, noise, contrast and range', () => {
    const r = LT.computeImageQualityMetrics(solid(16, 16, [128, 128, 128]));
    assert.equal(r.ok, true);
    assert.equal(r.coverage.grayscale, true);
    assert.equal(r.metrics.sharpness.available, true);
    assertClose(r.metrics.sharpness.value, 0, 1e-6, 'sharpness');
    assertClose(r.metrics.noiseLevel.value, 0, 1e-6, 'noise');
    assertClose(r.metrics.contrast.rms.value, 0, 1e-6, 'rms');
    assert.equal(r.metrics.dynamicRange.span, 0);
    assert.equal(r.metrics.clipping.nearBlackPct, 0);
    assert.equal(r.metrics.clipping.nearWhitePct, 0);
    assertClose(r.metrics.dynamicRange.mean, 128, 1e-9, 'mean');
  });

  test('completely black and white images report clipping', () => {
    const black = LT.computeImageQualityMetrics(solid(8, 8, [0, 0, 0]));
    const white = LT.computeImageQualityMetrics(solid(8, 8, [255, 255, 255]));
    assert.equal(black.metrics.clipping.nearBlackPct, 100);
    assert.equal(black.metrics.clipping.nearWhitePct, 0);
    assertClose(black.metrics.dynamicRange.mean, 0, 1e-9, 'black mean');
    assert.equal(white.metrics.clipping.nearBlackPct, 0);
    assert.equal(white.metrics.clipping.nearWhitePct, 100);
    assertClose(white.metrics.dynamicRange.mean, 255, 1e-9, 'white mean');
    const cmp = LT.compareImageQualityMetrics(solid(8, 8, [0, 0, 0]), solid(8, 8, [255, 255, 255]));
    assert.equal(cmp.comparison.clippingBlack.direction, 'decreased');
    assert.equal(cmp.comparison.clippingWhite.direction, 'increased');
    assert.equal(cmp.comparison.clippingBlack.relativeChange, -1);
    assert.equal(cmp.comparison.clippingWhite.relativeChange, null);
  });

  test('grayscale and color frames with identical luma match photometric metrics', () => {
    const gray = solid(10, 10, [80, 80, 80]);
    const color = frame(10, 10, () => [0, 136, 0]);
    const g = LT.computeImageQualityMetrics(gray);
    const c = LT.computeImageQualityMetrics(color);
    assert.equal(g.coverage.grayscale, true);
    assert.equal(c.coverage.grayscale, false);
    assertClose(c.metrics.contrast.rms.value, 0, 1e-6, 'color uniform rms');
    assertClose(c.metrics.sharpness.value, 0, 1e-6, 'color uniform sharpness');
    assertClose(c.metrics.noiseLevel.value, 0, 1e-6, 'color uniform noise');
  });

  test('transparent pixels are ignored', () => {
    const f = frame(8, 8, (x, y) => {
      if (y < 4) return [0, 0, 0, 0];
      return [200, 200, 200, 255];
    });
    const r = LT.computeImageQualityMetrics(f);
    assert.equal(r.coverage.transparentPixelCount, 32);
    assert.equal(r.coverage.opaquePixelCount, 32);
    assertClose(r.metrics.dynamicRange.mean, 200, 1e-6, 'opaque mean');
    assert.equal(r.metrics.clipping.nearBlackPct, 0);
    assert.equal(r.metrics.clipping.nearBlackCount, 0);
  });

  test('fully transparent image is covered but photometric metrics are unavailable', () => {
    const r = LT.computeImageQualityMetrics(solid(6, 6, [9, 9, 9], 0));
    assert.equal(r.ok, true);
    assert.equal(r.code, 'NO_OPAQUE_PIXELS');
    assert.equal(r.metrics.sharpness.available, false);
    assert.equal(r.metrics.noiseLevel.available, false);
    assert.equal(r.metrics.contrast.rms.available, false);
    assert.equal(r.metrics.dimensions.pixelCount, 36);
  });

  test('tiny images cannot form a 3×3 neighborhood', () => {
    const r = LT.computeImageQualityMetrics(solid(2, 2, [40, 40, 40]));
    assert.equal(r.ok, true);
    assert.equal(r.metrics.sharpness.available, false);
    assert.equal(r.metrics.noiseLevel.available, false);
    assert.equal(r.metrics.contrast.rms.available, true);
  });

  test('high-contrast checkerboard raises sharpness, contrast and range', () => {
    const checker = frame(16, 16, (x, y) => {
      const on = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
      return on ? [0, 0, 0] : [255, 255, 255];
    });
    const uniform = solid(16, 16, [128, 128, 128]);
    const a = LT.computeImageQualityMetrics(checker);
    const b = LT.computeImageQualityMetrics(uniform);
    assert.ok(a.metrics.sharpness.value > 10000, 'checker Tenengrad ' + a.metrics.sharpness.value);
    assert.ok(a.metrics.contrast.rms.value > b.metrics.contrast.rms.value);
    assert.equal(a.metrics.dynamicRange.span, 255);
    assert.ok(a.metrics.clipping.nearBlackPct > 40);
    assert.ok(a.metrics.clipping.nearWhitePct > 40);
  });

  test('linear ramp has gradient energy but near-zero Immerkaer noise', () => {
    const ramp = frame(32, 12, (x, y, w) => {
      const v = Math.round((255 * x) / (w - 1));
      return [v, v, v];
    });
    const r = LT.computeImageQualityMetrics(ramp);
    assert.ok(r.metrics.sharpness.value > 100, 'ramp sharpness ' + r.metrics.sharpness.value);
    assert.ok(
      r.metrics.noiseLevel.value < 0.05,
      'linear ramp must not be treated as noise, got σ=' + r.metrics.noiseLevel.value
    );
  });

  test('additive noise raises Immerkaer estimate versus a clean ramp', () => {
    const clean = frame(40, 16, (x, y, w) => {
      const v = Math.round((255 * x) / (w - 1));
      return [v, v, v];
    });
    const noisy = frame(40, 16, (x, y, w) => {
      const v = Math.round((255 * x) / (w - 1));
      const n = ((x * 13 + y * 29) % 11) - 5;
      const c = Math.max(0, Math.min(255, v + n * 8));
      return [c, c, c];
    });
    const a = LT.computeImageQualityMetrics(clean);
    const b = LT.computeImageQualityMetrics(noisy);
    assert.ok(
      b.metrics.noiseLevel.value > a.metrics.noiseLevel.value * 5,
      'noise σ ' + b.metrics.noiseLevel.value + ' vs clean ' + a.metrics.noiseLevel.value
    );
  });

  test('Immerkaer also responds to texture — documented limitation, not a bug', () => {
    const checker = frame(16, 16, (x, y) => ((x + y) % 2 === 0 ? [0, 0, 0] : [255, 255, 255]));
    const r = LT.computeImageQualityMetrics(checker);
    assert.ok(
      r.metrics.noiseLevel.value > 10,
      'texture inflates the noise estimator (limitation): ' + r.metrics.noiseLevel.value
    );
  });

  test('blurred edge has lower Tenengrad than a sharp edge', () => {
    const sharp = frame(24, 16, (x) => {
      const v = x < 12 ? 0 : 255;
      return [v, v, v];
    });
    const blurred = frame(24, 16, (x) => {
      let acc = 0;
      let n = 0;
      for (let k = -2; k <= 2; k += 1) {
        const xx = x + k;
        if (xx < 0 || xx >= 24) continue;
        acc += xx < 12 ? 0 : 255;
        n += 1;
      }
      const v = Math.round(acc / n);
      return [v, v, v];
    });
    const a = LT.computeImageQualityMetrics(sharp);
    const b = LT.computeImageQualityMetrics(blurred);
    assert.ok(
      b.metrics.sharpness.value < a.metrics.sharpness.value * 0.6,
      'blurred ' + b.metrics.sharpness.value + ' vs sharp ' + a.metrics.sharpness.value
    );
  });

  test('clipping thresholds apply identically and ignore isolated extremes in percentile span', () => {
    const f = frame(20, 10, (x, y, w, h) => {
      if (x === 0 && y === 0) return [0, 0, 0];
      if (x === w - 1 && y === h - 1) return [255, 255, 255];
      return [120, 120, 120];
    });
    const r = LT.computeImageQualityMetrics(f);
    assert.ok(r.metrics.clipping.nearBlackCount >= 1);
    assert.ok(r.metrics.clipping.nearWhiteCount >= 1);
    assert.equal(r.metrics.dynamicRange.span, 0);
    assert.ok(r.metrics.dynamicRange.max - r.metrics.dynamicRange.min > 200);
  });

  test('before/after compare of identical frames has zero deltas', () => {
    const f = solid(12, 12, [90, 100, 110]);
    const cmp = LT.compareImageQualityMetrics(f, f);
    assert.equal(cmp.ok, true);
    assert.equal(cmp.resolutionChanged, false);
    assert.equal(cmp.comparison.sharpness.direction, 'unchanged');
    assert.equal(cmp.comparison.noiseLevel.absoluteDifference, 0);
    assert.equal(cmp.comparison.contrastRms.relativeChange, 0);
    assert.equal(cmp.comparison.dimensions.changed, false);
    assert.match(cmp.notes[0], /not a universal quality score/i);
  });

  test('resolution change flags incomparable sharpness/noise and ×4 upscale note', () => {
    const small = frame(8, 6, (x, y) => [x * 20, y * 30, 40]);
    const large = frame(32, 24, (x, y) => [Math.floor(x / 4) * 20, Math.floor(y / 4) * 30, 40]);
    const cmp = LT.compareImageQualityMetrics(small, large);
    assert.equal(cmp.ok, true);
    assert.equal(cmp.resolutionChanged, true);
    assert.equal(cmp.comparison.dimensions.looksLikeUpscaleX4, true);
    assert.equal(cmp.comparison.dimensions.pixelCountRatio, 16);
    assert.equal(cmp.comparison.sharpness.comparable, 'no');
    assert.equal(cmp.comparison.noiseLevel.comparable, 'no');
    assert.equal(cmp.comparison.clippingBlack.comparable, 'yes');
    assert.equal(cmp.comparison.contrastRms.comparable, 'caution');
    assert.ok(cmp.notes.some((n) => /AI Upscale ×4/i.test(n)));
  });

  test('different same-resolution images produce direction indicators', () => {
    const flat = solid(16, 16, [128, 128, 128]);
    const contrasty = frame(16, 16, (x) => (x < 8 ? [20, 20, 20] : [220, 220, 220]));
    const cmp = LT.compareImageQualityMetrics(flat, contrasty);
    assert.equal(cmp.comparison.contrastRms.direction, 'increased');
    assert.equal(cmp.comparison.sharpness.direction, 'increased');
    assert.match(cmp.comparison.sharpness.interpretation, /not automatically better/i);
    assert.equal(cmp.comparison.dimensions.changed, false);
  });

  test('percentile helpers and luma weights are stable', () => {
    const hist = new Uint32Array(256);
    hist[10] = 50;
    hist[200] = 50;
    assert.equal(LT.percentileFromHistogram(hist, 100, 5), 10);
    assert.equal(LT.percentileFromHistogram(hist, 100, 95), 200);
    assert.equal(LT.percentileFromHistogram(hist, 0, 50), null);
    assertClose(LT.lumaFromRgb(255, 255, 255), 255, 1e-9, 'white luma');
    assertClose(LT.lumaFromRgb(0, 0, 0), 0, 1e-9, 'black luma');
  });

  test('performance: full-frame diagnostics stay cheap up to 1024² (no extra buffers)', () => {
    const sizes = [64, 256, 512, 1024];
    const rows = [];
    for (const s of sizes) {
      const f = frame(s, s, (x, y) => [(x * 3) % 256, (y * 5) % 256, (x + y) % 256]);
      const t0 = Date.now();
      const r = LT.computeImageQualityMetrics(f);
      const wall = Date.now() - t0;
      assert.equal(r.ok, true);
      assert.equal(r.metrics.dimensions.pixelCount, s * s);
      rows.push({ size: s + '×' + s, wallMs: wall, reportedMs: Math.round(r.meta.durationMs) });
    }
    console.log('    timing', JSON.stringify(rows));
    assert.ok(rows[rows.length - 1].wallMs < 8000, '1024² should finish well under 8s, got ' + rows[rows.length - 1].wallMs);
  });

  test('Compare page exposes Quality Metrics table (Stage 8.2)', () => {
    const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
    assert.match(html, /Показники якості/);
    assert.match(html, /id="quality-metrics-card"/);
    assert.match(html, /id="quality-metrics-table"/);
    assert.match(html, /<th scope="col">Показник<\/th>/);
    assert.match(html, /<th scope="col">Оригінал<\/th>/);
    assert.match(html, /<th scope="col">Покращене<\/th>/);
    assert.match(html, /<th scope="col">Зміна<\/th>/);
    assert.match(html, /data-metric="sharpness"/);
    assert.match(html, /data-metric="noise"/);
    assert.match(html, /data-metric="contrast"/);
    assert.match(html, /data-metric="dynamic-range"/);
    assert.match(html, /data-metric="clipping"/);
    assert.match(html, /data-metric="resolution"/);
    assert.match(html, /Різкість/);
    assert.match(html, /Рівень шуму/);
    assert.match(html, /Контраст/);
    assert.match(html, /Динамічний діапазон/);
    assert.match(html, /Відсікання/);
    assert.match(html, /Роздільність/);
    assert.match(html, /Автоматичний аналіз результату/);
    const compareIdx = html.indexOf('id="page-compare"');
    const qmIdx = html.indexOf('id="quality-metrics-card"');
    const exportIdx = html.indexOf('id="page-export"');
    assert.ok(compareIdx >= 0 && qmIdx > compareIdx && qmIdx < exportIdx, 'metrics sit on the Compare page');
  });

  test('Quality Metrics UI reuses compareImageQualityMetrics and does not reimplement operators', () => {
    const appJs = fs.readFileSync(path.join(root, 'frontend', 'js', 'app.js'), 'utf8');
    assert.match(appJs, /compareImageQualityMetrics/);
    assert.match(appJs, /scheduleQualityMetrics/);
    assert.match(appJs, /resetQualityMetricsUi/);
    assert.match(appJs, /analyzeEnhancementComparison/);
    assert.match(appJs, /непорівнянно/);
    assert.match(appJs, /AI Upscale ×4/);
    assert.match(appJs, /requestIdleCallback/);
    assert.doesNotMatch(appJs, /tenengradAt/);
    assert.doesNotMatch(appJs, /immerkaerAbsAt/);
    assert.doesNotMatch(appJs, /percentileFromHistogram/);
    assert.match(appJs, /не універсальна оцінка якості|не універсальну оцінку якості|не універсальна оцінка/);
  });
}
