/**
 * Dedicated research Worker for Restormer DPDD Single (Stage 6.1A).
 * Not wired into production engine / NAFNet / Upscale.
 *
 * Protocol: INIT | INFER | CANCEL | DISPOSE
 */
import { parentPort, workerData } from 'worker_threads';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import {
  prepareInferenceInput,
  postprocessOutput,
  rgbaToNchwFloat01,
  nchwToRgba,
} from './restormer-wasm-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ORT_DIR = path.join(root, 'vendor', 'onnxruntime');
const DEFAULT_MODEL = path.join(
  root,
  'vendor',
  'models',
  'restormer-dpdd-single',
  'restormer-dpdd-single.onnx'
);

const cancelled = new Set();
let session = null;
let ort = null;
let initPromise = null;

function post(type, requestId, extra, transfer) {
  parentPort.postMessage(Object.assign({ type, requestId }, extra || {}), transfer || []);
}

async function handleInit(msg) {
  const requestId = msg.requestId;
  initPromise = (async () => {
    post('PROGRESS', requestId, { stage: 'initialize', percent: 0 });
    ort = await import(pathToFileURL(path.join(ORT_DIR, 'ort.wasm.min.mjs')).href);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = pathToFileURL(ORT_DIR).href + '/';
    const modelPath = msg.config?.modelPath || DEFAULT_MODEL;
    const buf = await fs.promises.readFile(modelPath);
    session = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'] });
    post('PROGRESS', requestId, { stage: 'initialize', percent: 100 });
    return {
      inputNames: session.inputNames,
      outputNames: session.outputNames,
      modelPath,
    };
  })();
  try {
    const info = await initPromise;
    post('SUCCESS', requestId, { kind: 'INIT', info });
  } catch (err) {
    initPromise = null;
    session = null;
    post('ERROR', requestId, {
      error: { code: 'WORKER_INIT_FAILED', message: err.message || String(err) },
    });
  }
}

async function handleInfer(msg) {
  const requestId = msg.requestId;
  try {
    if (!session) throw Object.assign(new Error('not initialized'), { code: 'NOT_READY' });
    if (cancelled.has(requestId)) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });

    const { width, height, rgba } = msg.frame;
    if (!width || !height || !rgba) throw Object.assign(new Error('bad frame'), { code: 'INVALID_INPUT' });
    if (width > 512 || height > 512 || width * height > 512 * 512) {
      throw Object.assign(new Error('research worker max 512²'), { code: 'INPUT_TOO_LARGE' });
    }

    post('PROGRESS', requestId, { stage: 'preprocess', percent: 5 });
    const nchw = rgbaToNchwFloat01(new Uint8ClampedArray(rgba), height, width);
    const prepared = prepareInferenceInput(nchw, height, width);
    if (cancelled.has(requestId)) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });

    post('PROGRESS', requestId, { stage: 'inference', percent: 10 });
    const tensor = new ort.Tensor('float32', prepared.data, prepared.dims);
    const t0 = performance.now();
    const outMap = await session.run({ [session.inputNames[0]]: tensor });
    const inferMs = performance.now() - t0;
    if (cancelled.has(requestId)) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });

    post('PROGRESS', requestId, { stage: 'postprocess', percent: 90 });
    const restored = postprocessOutput(outMap[session.outputNames[0]].data, prepared);
    const outRgba = nchwToRgba(restored, height, width);
    post('PROGRESS', requestId, { stage: 'complete', percent: 100 });
    post(
      'SUCCESS',
      requestId,
      {
        kind: 'INFER',
        width,
        height,
        inferMs,
        rgba: outRgba.buffer,
      },
      [outRgba.buffer]
    );
  } catch (err) {
    post('ERROR', requestId, {
      error: { code: err.code || 'INFER_FAILED', message: err.message || String(err) },
    });
  } finally {
    cancelled.delete(requestId);
  }
}

parentPort.on('message', (msg) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'CANCEL') {
    cancelled.add(msg.requestId);
    return;
  }
  if (msg.type === 'INIT') {
    handleInit(msg);
    return;
  }
  if (msg.type === 'INFER') {
    handleInfer(msg);
    return;
  }
  if (msg.type === 'DISPOSE') {
    session = null;
    post('SUCCESS', msg.requestId, { kind: 'DISPOSE' });
  }
});

if (workerData?.throwOnStartup) throw new Error('Simulated worker startup failure');
