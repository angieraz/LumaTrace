/**
 * Stage 8.3 — automatic, reference-free enhancement analysis.
 * Loaded from tests/run-tests.mjs so `npm test` covers this module.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORBIDDEN =
  /якість покращ|стало кращ|об[''']єктивно|успішно віднов|оцінка якості:\s*\d/i;

export function registerEnhancementAnalysisTests({ test, assert, LT }) {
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

  function delta(orig, proc, extra) {
    const d = orig == null || proc == null ? null : proc - orig;
    let direction = 'undefined';
    if (d === 0) direction = 'unchanged';
    else if (d > 0) direction = 'increased';
    else if (d < 0) direction = 'decreased';
    return Object.assign(
      {
        original: orig,
        processed: proc,
        absoluteDifference: d,
        relativeChange: orig === 0 ? (proc === 0 ? 0 : null) : orig == null ? null : d / orig,
        direction: direction,
        comparable: 'yes',
        interpretation: '',
      },
      extra || {}
    );
  }

  function bundle(values) {
    const v = values || {};
    const sharpAvail = v.sharpnessAvailable !== false;
    const noiseAvail = v.noiseAvailable !== false;
    const contrastAvail = v.contrastAvailable !== false;
    const rangeAvail = v.rangeAvailable !== false;
    const clipAvail = v.clippingAvailable !== false;
    const w = v.w == null ? 32 : v.w;
    const h = v.h == null ? 32 : v.h;
    return {
      ok: true,
      metrics: {
        sharpness: { value: v.sharpness, available: sharpAvail },
        noiseLevel: { value: v.noise, available: noiseAvail },
        contrast: { rms: { value: v.contrast, available: contrastAvail } },
        dynamicRange: { span: v.range, available: rangeAvail },
        clipping: { nearBlackPct: v.black, nearWhitePct: v.white, available: clipAvail },
        dimensions: { width: w, height: h, pixelCount: w * h },
      },
    };
  }

  function fakeCompare(over) {
    const o = over || {};
    const ow = o.ow == null ? 32 : o.ow;
    const oh = o.oh == null ? 32 : o.oh;
    const pw = o.pw == null ? 32 : o.pw;
    const ph = o.ph == null ? 32 : o.ph;
    const changed = ow !== pw || oh !== ph;
    const scaleX = ow ? pw / ow : null;
    const scaleY = oh ? ph / oh : null;
    const looksLikeX4 =
      o.looksLikeX4 != null
        ? o.looksLikeX4
        : scaleX != null && Math.abs(scaleX - 4) < 1e-9 && Math.abs(scaleY - 4) < 1e-9;
    const orig = o.original || bundle(o.origVals || { sharpness: 100, noise: 2, contrast: 0.2, range: 80, black: 1, white: 1, w: ow, h: oh });
    const proc = o.processed || bundle(o.procVals || { sharpness: 100, noise: 2, contrast: 0.2, range: 80, black: 1, white: 1, w: pw, h: ph });
    return {
      ok: true,
      original: orig,
      processed: proc,
      resolutionChanged: changed,
      comparison: Object.assign(
        {
          sharpness: o.sharpness || delta(100, 100),
          noiseLevel: o.noiseLevel || delta(2, 2),
          contrastRms: o.contrastRms || delta(0.2, 0.2),
          dynamicRange: o.dynamicRange || delta(80, 80),
          clippingBlack: o.clippingBlack || delta(1, 1),
          clippingWhite: o.clippingWhite || delta(1, 1),
          dimensions: {
            original: orig.metrics.dimensions,
            processed: proc.metrics.dimensions,
            changed: changed,
            scaleX: scaleX,
            scaleY: scaleY,
            pixelCountRatio: orig.metrics.dimensions.pixelCount
              ? proc.metrics.dimensions.pixelCount / orig.metrics.dimensions.pixelCount
              : null,
            looksLikeUpscaleX4: looksLikeX4,
            comparable: 'yes',
          },
        },
        o.comparison || {}
      ),
    };
  }

  function byId(out, id) {
    return (out.observations || []).find((row) => row.id === id) || null;
  }

  function blob(out) {
    return (
      (out.summary || '') +
      ' ' +
      (out.observations || [])
        .map((row) => row.text)
        .join(' ')
    );
  }

  function assertSafe(out) {
    assert.equal(out.isQualityScore, false);
    assert.equal(out.score, undefined);
    assert.doesNotMatch(blob(out), FORBIDDEN);
    if (out.ok) {
      assert.match(out.summary, /не універсальна оцінка якості/);
    }
  }

  console.log('\nAutomatic enhancement analysis (Stage 8.3)');

  test('enhancement-analysis module is registered and has no metric operators', () => {
    assert.equal(typeof LT.analyzeEnhancementComparison, 'function');
    assert.equal(LT.IMAGE_ENHANCEMENT_ANALYSIS_VERSION, 1);
    assert.ok(LT.IMAGE_ENHANCEMENT_ANALYSIS_THRESHOLDS);
    assert.ok(LT.IMAGE_ENHANCEMENT_ANALYSIS_THRESHOLDS.sharpness.absMin > 0);
    const src = fs.readFileSync(path.join(root, 'core', 'quality', 'enhancement-analysis.js'), 'utf8');
    assert.doesNotMatch(src, /tenengradAt/);
    assert.doesNotMatch(src, /immerkaerAbsAt/);
    assert.doesNotMatch(src, /percentileFromHistogram/);
    assert.doesNotMatch(src, /computeImageQualityMetrics/);
    assert.doesNotMatch(src, /onnx|openai|fetch\(/i);
  });

  test('missing comparison is stated explicitly', () => {
    const out = LT.analyzeEnhancementComparison(null);
    assert.equal(out.ok, false);
    assert.equal(out.isQualityScore, false);
    assert.equal(out.observations.length, 0);
    assert.match(out.summary, /недоступний|немає успішного порівняння/i);
    const failed = LT.analyzeEnhancementComparison({ ok: false, code: 'INVALID_FRAME', message: 'Original: bad' });
    assert.equal(failed.ok, false);
    assert.match(failed.summary, /недоступний/);
  });

  test('sharpness increase is described without claiming better detail', () => {
    const out = LT.analyzeEnhancementComparison(
      fakeCompare({
        sharpness: delta(80, 200),
        origVals: { sharpness: 80, noise: 2, contrast: 0.2, range: 80, black: 1, white: 1 },
        procVals: { sharpness: 200, noise: 2, contrast: 0.2, range: 80, black: 1, white: 1 },
      })
    );
    assert.equal(out.ok, true);
    const row = byId(out, 'sharpness');
    assert.ok(row, 'expected sharpness observation');
    assert.match(row.text, /зросла/);
    assert.match(row.text, /не обов’язково краща деталізація/);
    assertSafe(out);
  });

  test('sharpness decrease is described without claiming worse quality', () => {
    const out = LT.analyzeEnhancementComparison(
      fakeCompare({
        sharpness: delta(240, 40),
      })
    );
    const row = byId(out, 'sharpness');
    assert.ok(row);
    assert.match(row.text, /знизилась/);
    assert.match(row.text, /не обов/i);
    assertSafe(out);
  });

  test('noise estimate increase mentions texture limitations', () => {
    const out = LT.analyzeEnhancementComparison(
      fakeCompare({
        noiseLevel: delta(1.0, 2.2),
      })
    );
    const row = byId(out, 'noiseLevel');
    assert.ok(row);
    assert.match(row.text, /зросла/);
    assert.match(row.text, /текстур/i);
    assertSafe(out);
  });

  test('noise estimate decrease does not claim better image quality', () => {
    const out = LT.analyzeEnhancementComparison(
      fakeCompare({
        noiseLevel: delta(3.0, 1.0),
      })
    );
    const row = byId(out, 'noiseLevel');
    assert.ok(row);
    assert.match(row.text, /знизилась/);
    assert.match(row.text, /не доводить кращу якість/);
    assertSafe(out);
  });

  test('contrast and dynamic range changes stay neutral', () => {
    const up = LT.analyzeEnhancementComparison(
      fakeCompare({
        contrastRms: delta(0.1, 0.25),
        dynamicRange: delta(40, 120),
      })
    );
    assert.match(byId(up, 'contrast').text, /зріс/);
    assert.match(byId(up, 'contrast').text, /не автоматичне покращення/);
    assert.match(byId(up, 'dynamicRange').text, /розширився/);
    assert.match(byId(up, 'dynamicRange').text, /не означає краще/);
    const down = LT.analyzeEnhancementComparison(
      fakeCompare({
        contrastRms: delta(0.3, 0.05),
        dynamicRange: delta(180, 40),
      })
    );
    assert.match(byId(down, 'contrast').text, /знизився/);
    assert.match(byId(down, 'dynamicRange').text, /звузився/);
    assertSafe(up);
    assertSafe(down);
  });

  test('increased clipping is a warning about possible tonal loss', () => {
    const out = LT.analyzeEnhancementComparison(
      fakeCompare({
        clippingBlack: delta(1, 8),
        clippingWhite: delta(0.5, 6),
      })
    );
    const black = byId(out, 'clippingBlack');
    const white = byId(out, 'clippingWhite');
    assert.equal(black.severity, 'warning');
    assert.equal(white.severity, 'warning');
    assert.match(black.text, /втрата тональних деталей/);
    assert.match(white.text, /втрата тональних деталей/);
    assert.ok(out.warnings.length >= 2);
    assert.match(out.summary, /відсікання/);
    assertSafe(out);
  });

  test('insignificant fluctuations are not reported', () => {
    const out = LT.analyzeEnhancementComparison(
      fakeCompare({
        sharpness: delta(100, 105),
        noiseLevel: delta(2.0, 2.05),
        contrastRms: delta(0.2, 0.204),
        dynamicRange: delta(80, 83),
        clippingBlack: delta(1.0, 1.4),
        clippingWhite: delta(1.0, 1.2),
      })
    );
    assert.equal(byId(out, 'sharpness'), null);
    assert.equal(byId(out, 'noiseLevel'), null);
    assert.equal(byId(out, 'contrast'), null);
    assert.equal(byId(out, 'dynamicRange'), null);
    assert.equal(byId(out, 'clippingBlack'), null);
    assert.equal(byId(out, 'clippingWhite'), null);
    assert.match(out.summary, /Істотних змін/);
    assertSafe(out);
  });

  test('unavailable photometric metrics are stated explicitly', () => {
    const orig = bundle({
      sharpness: null,
      sharpnessAvailable: false,
      noise: null,
      noiseAvailable: false,
      contrast: null,
      contrastAvailable: false,
      range: null,
      rangeAvailable: false,
      black: null,
      white: null,
      clippingAvailable: false,
    });
    const proc = orig;
    const out = LT.analyzeEnhancementComparison(
      fakeCompare({
        original: orig,
        processed: proc,
        sharpness: delta(null, null, { comparable: 'no', direction: 'undefined' }),
        noiseLevel: delta(null, null, { comparable: 'no', direction: 'undefined' }),
        contrastRms: delta(null, null, { comparable: 'no', direction: 'undefined' }),
        dynamicRange: delta(null, null, { comparable: 'no', direction: 'undefined' }),
        clippingBlack: delta(null, null, { comparable: 'no', direction: 'undefined' }),
        clippingWhite: delta(null, null, { comparable: 'no', direction: 'undefined' }),
      })
    );
    assert.match(byId(out, 'sharpness').text, /недоступний|неповний/);
    assert.match(byId(out, 'noiseLevel').text, /недоступна/);
    assert.match(byId(out, 'contrast').text, /недоступний/);
    assert.match(byId(out, 'dynamicRange').text, /недоступний/);
    assert.match(byId(out, 'clipping').text, /недоступний/);
    assertSafe(out);
  });

  test('AI Upscale ×4 explains resolution and does not treat sharpness/noise as like-for-like', () => {
    const orig = bundle({ sharpness: 50, noise: 1.2, contrast: 0.15, range: 70, black: 2, white: 1, w: 8, h: 8 });
    const proc = bundle({ sharpness: 400, noise: 0.4, contrast: 0.16, range: 72, black: 2, white: 8, w: 32, h: 32 });
    const out = LT.analyzeEnhancementComparison(
      fakeCompare({
        ow: 8,
        oh: 8,
        pw: 32,
        ph: 32,
        looksLikeX4: true,
        original: orig,
        processed: proc,
        sharpness: delta(50, 400, { comparable: 'no' }),
        noiseLevel: delta(1.2, 0.4, { comparable: 'no' }),
        contrastRms: delta(0.15, 0.16, { comparable: 'caution' }),
        dynamicRange: delta(70, 72, { comparable: 'caution' }),
        clippingBlack: delta(2, 2, { comparable: 'yes' }),
        clippingWhite: delta(1, 8, { comparable: 'yes' }),
      }),
      { methodId: 'ai-upscale-x4' }
    );
    assert.equal(out.context.looksLikeX4, true);
    assert.match(byId(out, 'resolution').text, /4 рази/);
    assert.match(byId(out, 'sharpness').text, /непорівнянна/);
    assert.doesNotMatch(byId(out, 'sharpness').text, /зросла/);
    assert.match(byId(out, 'noiseLevel').text, /непорівнянна/);
    assert.doesNotMatch(byId(out, 'noiseLevel').text, /знизилась/);
    assert.equal(byId(out, 'clippingWhite').severity, 'warning');
    assert.match(out.summary, /×4/);
    assert.match(out.summary, /відсікання можна зіставити/i);
    assertSafe(out);
  });

  test('AI Deblurring describes measured change without claiming motion-blur restoration', () => {
    const out = LT.analyzeEnhancementComparison(
      fakeCompare({
        sharpness: delta(40, 180),
      }),
      { methodId: 'ai-deblur-nafnet-gopro-w32' }
    );
    assert.ok(byId(out, 'deblur'));
    assert.match(byId(out, 'deblur').text, /не підтверджують відновлення рухового розмиття/);
    assert.match(out.summary, /не доводять успішного відновлення саме рухового розмиття/);
    assert.doesNotMatch(blob(out), /успішно віднов/);
    assertSafe(out);
  });

  test('real compareImageQualityMetrics: sharpness up/down and clipping', () => {
    const gray = solid(24, 24, [128, 128, 128]);
    const checker = frame(24, 24, (x, y) => {
      const on = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
      return on ? [0, 0, 0] : [255, 255, 255];
    });
    const up = LT.analyzeEnhancementComparison(LT.compareImageQualityMetrics(gray, checker));
    assert.match(byId(up, 'sharpness').text, /зросла/);
    assert.ok(up.warnings.some((w) => w.id === 'clippingBlack' || w.id === 'clippingWhite'));
    const down = LT.analyzeEnhancementComparison(LT.compareImageQualityMetrics(checker, gray));
    assert.match(byId(down, 'sharpness').text, /знизилась/);
    assertSafe(up);
    assertSafe(down);
  });

  test('real compareImageQualityMetrics: noise estimate up/down', () => {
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
    const up = LT.analyzeEnhancementComparison(LT.compareImageQualityMetrics(clean, noisy));
    assert.match(byId(up, 'noiseLevel').text, /зросла/);
    const down = LT.analyzeEnhancementComparison(LT.compareImageQualityMetrics(noisy, clean));
    assert.match(byId(down, 'noiseLevel').text, /знизилась/);
    assertSafe(up);
    assertSafe(down);
  });

  test('real compareImageQualityMetrics: identical frames are insignificant', () => {
    const f = frame(16, 16, (x, y) => [(x * 17) % 256, (y * 9) % 256, 120]);
    const out = LT.analyzeEnhancementComparison(LT.compareImageQualityMetrics(f, f));
    assert.equal(byId(out, 'sharpness'), null);
    assert.equal(byId(out, 'noiseLevel'), null);
    assert.match(out.summary, /Істотних змін/);
    assertSafe(out);
  });

  test('real compareImageQualityMetrics: tiny frames report missing neighborhood metrics', () => {
    const a = solid(2, 2, [40, 40, 40]);
    const b = solid(2, 2, [80, 80, 80]);
    const cmp = LT.compareImageQualityMetrics(a, b);
    const out = LT.analyzeEnhancementComparison(cmp);
    assert.equal(cmp.original.metrics.sharpness.available, false);
    assert.match(byId(out, 'sharpness').text, /недоступний|неповний/);
    assert.match(byId(out, 'noiseLevel').text, /недоступна/);
    assertSafe(out);
  });

  test('real compareImageQualityMetrics: ×4 pair is incomparable for sharpness/noise', () => {
    const small = frame(8, 8, (x, y) => (x + y) % 2 === 0 ? [20, 20, 20] : [200, 200, 200]);
    const large = frame(32, 32, (x, y) => (x + y) % 2 === 0 ? [20, 20, 20] : [200, 200, 200]);
    const cmp = LT.compareImageQualityMetrics(small, large);
    assert.equal(cmp.comparison.dimensions.looksLikeUpscaleX4, true);
    const out = LT.analyzeEnhancementComparison(cmp, { methodId: 'ai-upscale-x4' });
    assert.match(byId(out, 'resolution').text, /4 рази/);
    assert.match(byId(out, 'sharpness').text, /непорівнянна/);
    assert.match(byId(out, 'noiseLevel').text, /непорівнянна/);
    assert.equal(cmp.comparison.clippingBlack.comparable, 'yes');
    assertSafe(out);
  });

  test('Compare page hosts the analysis section next to Quality Metrics', () => {
    const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
    assert.match(html, /Автоматичний аналіз результату/);
    assert.match(html, /id="enhancement-analysis"/);
    assert.match(html, /id="enhancement-analysis-list"/);
    assert.match(html, /id="enhancement-analysis-summary"/);
    assert.match(html, /core\/quality\/enhancement-analysis\.js/);
    const card = html.indexOf('id="quality-metrics-card"');
    const analysis = html.indexOf('id="enhancement-analysis"');
    const table = html.indexOf('id="quality-metrics-table"');
    const exportIdx = html.indexOf('id="page-export"');
    assert.ok(card >= 0 && table > card && analysis > table && analysis < exportIdx);
  });

  test('UI reuses compare + analyze modules and does not schedule analysis on reject/cancel', () => {
    const appJs = fs.readFileSync(path.join(root, 'frontend', 'js', 'app.js'), 'utf8');
    assert.match(appJs, /analyzeEnhancementComparison/);
    assert.match(appJs, /renderEnhancementAnalysis/);
    assert.match(appJs, /resetEnhancementAnalysisUi/);
    assert.match(appJs, /Автоматичний аналіз з’явиться після успішного застосування методу/);
    const successIdx = appJs.indexOf('function finishSuccess');
    const failIdx = appJs.indexOf('function finishFailure');
    const schedInSuccess = appJs.slice(successIdx, failIdx);
    assert.match(schedInSuccess, /scheduleQualityMetrics/);
    const failBody = appJs.slice(failIdx, appJs.indexOf('async function applyAiUpscale'));
    assert.doesNotMatch(failBody, /scheduleQualityMetrics/);
    assert.doesNotMatch(failBody, /renderEnhancementAnalysis/);
    assert.match(appJs, /if \(code === 'NAFNET_QUALITY_REJECTED'\)[\s\S]{0,500}finishFailure/);
    assert.doesNotMatch(
      appJs,
      /if \(code === 'NAFNET_QUALITY_REJECTED'\)[\s\S]{0,500}scheduleQualityMetrics/
    );
    assert.doesNotMatch(appJs, /tenengradAt/);
    assert.doesNotMatch(appJs, /immerkaerAbsAt/);
  });
}
