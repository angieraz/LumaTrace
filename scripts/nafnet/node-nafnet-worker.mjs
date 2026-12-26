/**
 * Node worker_threads entry for Stage 5.2D NAFNet tests.
 * workerData faults: crashOnDeblur, hangModelFetch, throwOnStartup
 */
import { parentPort, workerData } from 'worker_threads';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const faults = workerData || {};
if (faults.throwOnStartup) throw new Error('Simulated worker startup failure');

const require = createRequire(import.meta.url);
const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'core');
require(path.join(core, 'image-frame.js'));
require(path.join(core, 'result.js'));
require(path.join(core, 'quality', 'nafnet-quality-gates.js'));
require(path.join(core, 'adapters', 'nafnet-deblur-adapter.js'));
require(path.join(core, 'workers', 'nafnet-worker-core.js'));
const LT = globalThis.LumaTrace;

const host = LT.createNafnetWorkerHost({
  post: (message, transfer) => parentPort.postMessage(message, transfer || []),
  lumaTrace: LT,
  origin: null,
  allowFileUrls: true,
  fetchModel: async (url) => {
    if (faults.hangModelFetch) return new Promise(() => {});
    const u = new URL(url);
    if (u.protocol !== 'file:') throw new Error('Node test worker only reads file: model URLs, got ' + u.protocol);
    const bytes = await fs.promises.readFile(u);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  },
});

parentPort.on('message', (message) => {
  if (faults.crashOnDeblur && message && message.type === 'DEBLUR') process.exit(7);
  host.handleMessage(message);
});
