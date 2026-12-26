/**
 * Node worker_threads entry for Stage 5.5D resolution benchmarks.
 *
 * Custom research host (elevated pixel / timeout caps) + research deblur override.
 * Production worker-core validation (384×384 / 600s) is intentionally not used here.
 * Production source files on disk are not modified.
 */
import { parentPort, workerData } from 'worker_threads';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { installResearchDeblurOverride, RESEARCH_HARD_MAX_PIXELS } from './nafnet-research-deblur.mjs';

const faults = workerData || {};
if (faults.throwOnStartup) throw new Error('Simulated worker startup failure');

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const core = path.join(root, 'core');

require(path.join(core, 'image-frame.js'));
require(path.join(core, 'result.js'));
require(path.join(core, 'quality', 'nafnet-quality-gates.js'));
require(path.join(core, 'adapters', 'nafnet-deblur-adapter.js'));

const LT = globalThis.LumaTrace;
const researchMax = faults.researchMaxPixels || RESEARCH_HARD_MAX_PIXELS;
const MAX_SIDE = 2048;
const MAX_TIMEOUT_MS = 900000;
installResearchDeblurOverride(LT, researchMax);

let initPromise = null;
let initInfo = null;
const cancelled = new Set();

function post(type, requestId, extra, transfer) {
  const msg = Object.assign({ type: type, requestId: requestId }, extra || {});
  parentPort.postMessage(msg, transfer || []);
}

function serializeError(err, fallback) {
  return {
    code: (err && err.code) || fallback || 'NAFNET_FAILED',
    message: err && err.message ? err.message : String(err),
  };
}

async function handleInit(msg) {
  const config = msg.config || {};
  initPromise = (async () => {
    await LT.ensureNafnetSession({
      modelUrl: config.modelUrl,
      timeoutMs: config.sessionTimeoutMs || 180000,
      runtime: {
        moduleUrl: config.ortModuleUrl,
        wasmPaths: config.wasmPaths,
        numThreads: 1,
        timeoutMs: config.runtimeTimeoutMs || 60000,
      },
      fetchModel: async (url) => {
        if (faults.hangModelFetch) return new Promise(() => {});
        const u = new URL(url);
        if (u.protocol !== 'file:') throw new Error('Research worker only reads file: model URLs');
        const bytes = await fs.promises.readFile(u);
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      },
    });
    const st = LT.getNafnetDeblurState();
    initInfo = Object.assign({}, st.sessionInfo || {}, { researchMaxPixels: researchMax });
    return initInfo;
  })();
  try {
    post('PROGRESS', msg.requestId, { stage: 'initialize', percent: 0 });
    const info = await initPromise;
    post('PROGRESS', msg.requestId, { stage: 'initialize', percent: 100 });
    post('SUCCESS', msg.requestId, { kind: 'INIT', info: info });
  } catch (err) {
    initPromise = null;
    post('ERROR', msg.requestId, { error: serializeError(err, 'WORKER_INIT_FAILED') });
  }
}

async function handleDeblur(msg) {
  if (!initPromise) {
    post('ERROR', msg.requestId, { error: { code: 'NOT_INITIALIZED', message: 'Call INIT before DEBLUR.' } });
    return;
  }
  await initPromise;
  if (cancelled.has(msg.requestId)) {
    cancelled.delete(msg.requestId);
    post('ERROR', msg.requestId, { error: { code: 'CANCELLED', message: 'NAFNet request was cancelled.' } });
    return;
  }

  const frameMsg = msg.frame || {};
  const w = frameMsg.width;
  const h = frameMsg.height;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
    post('ERROR', msg.requestId, { error: { code: 'INVALID_INPUT', message: 'Bad frame dimensions.' } });
    return;
  }
  if (w > MAX_SIDE || h > MAX_SIDE) {
    post('ERROR', msg.requestId, {
      error: { code: 'INPUT_TOO_LARGE', message: 'Frame exceeds ' + MAX_SIDE + 'px per side.' },
    });
    return;
  }
  if (w * h > researchMax) {
    post('ERROR', msg.requestId, {
      error: { code: 'INPUT_TOO_LARGE', message: 'Frame exceeds research max ' + researchMax + ' pixels.' },
    });
    return;
  }
  if (!(frameMsg.buffer instanceof ArrayBuffer) || frameMsg.buffer.byteLength !== w * h * 4) {
    post('ERROR', msg.requestId, { error: { code: 'INVALID_INPUT', message: 'Bad RGBA buffer.' } });
    return;
  }

  const options = msg.options || {};
  if (options.timeoutMs != null) {
    if (typeof options.timeoutMs !== 'number' || options.timeoutMs <= 0 || options.timeoutMs > MAX_TIMEOUT_MS) {
      post('ERROR', msg.requestId, { error: { code: 'INVALID_MESSAGE', message: 'timeoutMs out of range.' } });
      return;
    }
  }
  if (options.maxInputPixels != null) {
    if (!Number.isInteger(options.maxInputPixels) || options.maxInputPixels < 1 || options.maxInputPixels > researchMax) {
      post('ERROR', msg.requestId, { error: { code: 'INVALID_MESSAGE', message: 'maxInputPixels out of research range.' } });
      return;
    }
  }

  post('PROGRESS', msg.requestId, { stage: 'preprocess', percent: 5 });
  const rgba = new Uint8ClampedArray(frameMsg.buffer);
  const frame = LT.createFrameFromBuffer(w, h, rgba);
  post('PROGRESS', msg.requestId, { stage: 'inference', percent: 15 });

  if (faults.crashOnDeblur) process.exit(7);

  const result = await LT.deblurImageFrame(frame, {
    assumeMainThread: false,
    timeoutMs: options.timeoutMs || MAX_TIMEOUT_MS,
    maxInputPixels: options.maxInputPixels || researchMax,
    session: {},
  });

  if (cancelled.has(msg.requestId)) {
    cancelled.delete(msg.requestId);
    post('ERROR', msg.requestId, { error: { code: 'CANCELLED', message: 'NAFNet request was cancelled.' } });
    return;
  }

  if (!result.ok) {
    post('ERROR', msg.requestId, {
      error: serializeError((result.errors && result.errors[0]) || { code: 'NAFNET_FAILED', message: 'Deblur failed.' }),
      result: result,
    });
    return;
  }

  post('PROGRESS', msg.requestId, { stage: 'complete', percent: 100 });
  const image = result.image;
  const buffer = image.data.buffer.slice(image.data.byteOffset, image.data.byteOffset + image.data.byteLength);
  result.image = { width: image.width, height: image.height, buffer: buffer };
  if (result.meta) result.meta.worker = { research: true, researchMaxPixels: researchMax, init: initInfo };
  post('SUCCESS', msg.requestId, { kind: 'DEBLUR', result: result }, [buffer]);
}

parentPort.on('message', (message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'INIT') {
    handleInit(message);
    return;
  }
  if (message.type === 'CANCEL') {
    cancelled.add(message.requestId);
    return;
  }
  if (message.type === 'DEBLUR') {
    handleDeblur(message).catch((err) => {
      post('ERROR', message.requestId, { error: serializeError(err, 'NAFNET_FAILED') });
    });
    return;
  }
  post('ERROR', message.requestId || 'unknown', {
    error: { code: 'INVALID_MESSAGE', message: 'Unsupported type ' + message.type },
  });
});
