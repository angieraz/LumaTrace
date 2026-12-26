/**
 * LumaTrace — dedicated module Worker for NAFNet deblur (Stage 5.2D).
 * Create with: new Worker('/core/workers/nafnet-deblur.worker.js', { type: 'module' })
 * Independent of the Super-Resolution worker lifecycle.
 */
import '../image-frame.js';
import '../result.js';
import '../quality/nafnet-quality-gates.js';
import '../adapters/nafnet-deblur-adapter.js';
import './nafnet-worker-core.js';

const host = self.LumaTrace.createNafnetWorkerHost({
  post: (message, transfer) => self.postMessage(message, transfer || []),
  lumaTrace: self.LumaTrace,
  origin: self.location.origin,
  allowFileUrls: false,
});

self.onmessage = (event) => host.handleMessage(event.data);
