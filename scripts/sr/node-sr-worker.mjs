/**
 * Node worker_threads entry for Stage 4.2C tests. Wires the same worker host used by the
 * browser module Worker to parentPort. Model bytes are read from file: URLs (Node fetch
 * cannot read files). workerData fault injection is for tests only:
 *   crashOnUpscale  — exit the thread when an UPSCALE arrives (unexpected termination)
 *   hangModelFetch  — never resolve the model read (init timeout)
 *   throwOnStartup  — throw before the host exists (worker startup failure)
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
require(path.join(core, 'adapters', 'onnx-runtime-adapter.js'));
require(path.join(core, 'adapters', 'super-resolution-adapter.js'));
require(path.join(core, 'adapters', 'super-resolution-tiling.js'));
require(path.join(core, 'workers', 'super-resolution-worker-core.js'));
const LT = globalThis.LumaTrace;

const host = LT.createSuperResolutionWorkerHost({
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
  if (faults.crashOnUpscale && message && message.type === 'UPSCALE') process.exit(7);
  host.handleMessage(message);
});
