/**
 * LumaTrace — dedicated module Worker for Real-ESRGAN ×4 (Stage 4.2C).
 * Create with: new Worker('/core/workers/super-resolution.worker.js', { type: 'module' })
 * Loads only core frame/result/runtime/adapter code; no UI modules.
 * ONNX Runtime and the model are fetched from /vendor/ (same origin) on INIT.
 */
import '../image-frame.js';
import '../result.js';
import '../adapters/onnx-runtime-adapter.js';
import '../adapters/super-resolution-adapter.js';
import '../adapters/super-resolution-tiling.js';
import './super-resolution-worker-core.js';

const host = self.LumaTrace.createSuperResolutionWorkerHost({
  post: (message, transfer) => self.postMessage(message, transfer || []),
  lumaTrace: self.LumaTrace,
  origin: self.location.origin,
  allowFileUrls: false,
});

self.onmessage = (event) => host.handleMessage(event.data);
