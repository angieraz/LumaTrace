/**
 * Stage 5.5B — NAFNet engine registration / async ProcessingResult checks (fake Worker client).
 * Does not load the ONNX model. Complements tests/run-tests.mjs NAFNet section.
 *
 * Usage: node scripts/nafnet/verify-nafnet-engine.mjs
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);

for (const file of [
  'image-io.js',
  'analysis.js',
  'enhance.js',
  'export.js',
  'image-frame.js',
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
  require(path.join(root, 'core', file));
}

const LT = globalThis.LumaTrace;
const METHOD_ID = 'ai-deblur-nafnet-gopro-w32';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    const detail = await fn();
    passed += 1;
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name}\n      ${err.stack || err.message}`);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(typeof message === 'function' ? message() : message || 'assertion failed');
}

function codeError(code, message) {
  return Object.assign(new Error(message || code), { code });
}

function frame(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 1) data[i] = (i * 13) & 255;
  return LT.createFrameFromBuffer(w, h, data);
}

function fakeClient(behaviour) {
  const calls = [];
  let disposed = false;
  const run =
    behaviour ||
    ((call) => {
      if (call.opts.onProgress) {
        call.opts.onProgress({ requestId: call.id, stage: 'inference', percent: 40 });
      }
      const f = call.frame;
      return {
        ok: true,
        image: LT.createFrameFromBuffer(f.width, f.height, new Uint8ClampedArray(f.data)),
        steps: [],
        errors: [],
        meta: {
          methodId: METHOD_ID,
          modelId: 'nafnet-gopro-w32',
          modelSha256: '4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936',
          executionProviders: ['wasm'],
          durationMs: 9,
          originalSize: [f.width, f.height],
          outputSize: [f.width, f.height],
          qualityGates: { decision: 'accept' },
          clipping: { clipPct: 0 },
        },
      };
    });
  return {
    calls,
    deblur(f, opts) {
      const call = { frame: f, opts, id: 'naf-engine-' + (calls.length + 1) };
      calls.push(call);
      const promise = (async () => {
        if (opts.signal && opts.signal.aborted) throw codeError('CANCELLED');
        return run(call);
      })();
      return {
        requestId: call.id,
        promise,
        cancel: () => true,
        then: (a, b) => promise.then(a, b),
        catch: (b) => promise.catch(b),
        finally: (c) => promise.finally(c),
      };
    },
    getState: () => ({ disposed }),
    dispose: () => {
      disposed = true;
    },
  };
}

console.log('LumaTrace Stage 5.5B — NAFNet engine integration (fake worker)\n');

await check('method registered with async / sourceOnly / deblurring category', () => {
  const engine = LT.createEnhancementEngine();
  const m = engine.getMethod(METHOD_ID);
  assert(m && m.async && m.sourceOnly && m.workerCapable && m.preservesInput);
  assert(m.category === 'deblurring');
  assert(m.name === 'AI Deblurring');
  assert(engine.listMethods().some((x) => x.id === 'ai-upscale-x4'), 'Upscale still registered');
  assert(engine.getNafnetDeblurProvider() !== engine.getSuperResolutionProvider());
  return `${engine.listMethods().length} methods`;
});

await check('successful runMethod preserves size and metadata', async () => {
  const client = fakeClient();
  const engine = LT.createEnhancementEngine({ nafnetDeblur: { client } });
  const src = frame(24, 20);
  const before = new Uint8ClampedArray(src.data);
  const r = await engine.runMethod(src, METHOD_ID);
  assert(r.ok === true);
  assert(r.image.width === 24 && r.image.height === 20);
  assert(r.meta.methodMeta[METHOD_ID].modelId === 'nafnet-gopro-w32');
  assert(client.calls[0].opts.transferInput === false);
  assert(src.data.every((v, i) => v === before[i]));
  return '24×20';
});

await check('quality reject → ok:false image:null NAFNET_QUALITY_REJECTED', async () => {
  const engine = LT.createEnhancementEngine({
    nafnetDeblur: {
      client: fakeClient(() => ({
        ok: false,
        image: null,
        steps: [],
        errors: [{ code: 'NAFNET_QUALITY_REJECTED', message: 'reject' }],
        meta: { methodId: METHOD_ID, qualityGates: { decision: 'reject' }, clipping: { clipPct: 55 } },
      })),
    },
  });
  const r = await engine.runMethod(frame(16, 16), METHOD_ID);
  assert(r.ok === false && r.image === null);
  assert(r.errors[0].code === 'NAFNET_QUALITY_REJECTED');
  assert(r.meta.methodMeta[METHOD_ID].qualityGates.decision === 'reject');
});

await check('oversize rejected before worker; cancel and supersede work', async () => {
  const client = fakeClient();
  const engine = LT.createEnhancementEngine({ nafnetDeblur: { client } });
  const over = await engine.runMethod(frame(385, 10), METHOD_ID);
  assert(over.errors[0].code === 'INCOMPATIBLE');
  assert(client.calls.length === 0);
  const ac = new AbortController();
  ac.abort();
  const cancelled = await engine.runMethod(frame(8, 8), METHOD_ID, {}, { signal: ac.signal });
  assert(cancelled.errors[0].code === 'CANCELLED');

  const releases = [];
  const slow = fakeClient(
    (call) =>
      new Promise((resolve) =>
        releases.push(() =>
          resolve({
            ok: true,
            image: LT.createFrameFromBuffer(call.frame.width, call.frame.height, new Uint8ClampedArray(call.frame.data)),
            steps: [],
            errors: [],
            meta: { methodId: METHOD_ID, modelId: 'nafnet-gopro-w32', originalSize: [call.frame.width, call.frame.height], outputSize: [call.frame.width, call.frame.height] },
          })
        )
      )
  );
  const eng2 = LT.createEnhancementEngine({ nafnetDeblur: { client: slow } });
  const first = eng2.runUiEnhancementAsync({ frame: frame(8, 8), methodId: METHOD_ID });
  await new Promise((r) => setTimeout(r, 0));
  const second = eng2.runUiEnhancementAsync({ frame: frame(9, 9), methodId: METHOD_ID });
  await new Promise((r) => setTimeout(r, 0));
  releases[0]();
  releases[1]();
  const [a, b] = await Promise.all([first, second]);
  assert(a.errors[0].code === 'SUPERSEDED');
  assert(b.ok === true && b.image.width === 9);
});

await check('Auto / Balanced never select NAFNet', () => {
  for (const id of ['auto', 'balanced']) {
    const steps = LT.planUiEnhancementSteps(id, {}, {});
    assert(steps[0].methodId === 'basic-adjust');
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
