/**
 * Smoke-test the Restormer research Worker (INIT + 128 INFER + CANCEL recovery).
 */
import { Worker } from 'worker_threads';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const workerPath = path.join(root, 'scripts', 'restormer', 'node-restormer-research-worker.mjs');
const OUT = path.join(root, 'docs', 'research', 'restormer-dpdd', 'research-worker.json');

function once(worker, predicate, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    const onMsg = (msg) => {
      if (predicate(msg)) {
        clearTimeout(t);
        worker.off('message', onMsg);
        resolve(msg);
      }
    };
    worker.on('message', onMsg);
  });
}

async function main() {
  const report = { checks: [], ok: true };
  const worker = new Worker(workerPath);
  const fail = (name, err) => {
    report.ok = false;
    report.checks.push({ name, ok: false, error: String(err) });
    console.log('✗', name, err);
  };
  const pass = (name, detail) => {
    report.checks.push({ name, ok: true, detail });
    console.log('✓', name, detail ? JSON.stringify(detail) : '');
  };

  try {
    worker.postMessage({ type: 'INIT', requestId: 'init-1', config: {} });
    const initMsg = await once(worker, (m) => m.requestId === 'init-1' && (m.type === 'SUCCESS' || m.type === 'ERROR'));
    if (initMsg.type !== 'SUCCESS') throw new Error(JSON.stringify(initMsg.error));
    pass('INIT', { inferReady: true });

    const w = 128;
    const h = 128;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = 40 + (i % 180);
      rgba[i * 4 + 1] = 60;
      rgba[i * 4 + 2] = 90;
      rgba[i * 4 + 3] = 255;
    }
    worker.postMessage(
      { type: 'INFER', requestId: 'inf-1', frame: { width: w, height: h, rgba: rgba.buffer } },
      [rgba.buffer]
    );
    const inf = await once(worker, (m) => m.requestId === 'inf-1' && (m.type === 'SUCCESS' || m.type === 'ERROR'), 120000);
    if (inf.type !== 'SUCCESS') throw new Error(JSON.stringify(inf.error));
    pass('INFER 128×128', { inferMs: inf.inferMs, bytes: inf.rgba?.byteLength });

    // Cancel a second request immediately
    const rgba2 = new Uint8ClampedArray(w * h * 4);
    rgba2.fill(128);
    worker.postMessage(
      { type: 'INFER', requestId: 'inf-cancel', frame: { width: w, height: h, rgba: rgba2.buffer } },
      [rgba2.buffer]
    );
    worker.postMessage({ type: 'CANCEL', requestId: 'inf-cancel' });
    const cancelled = await once(
      worker,
      (m) => m.requestId === 'inf-cancel' && (m.type === 'SUCCESS' || m.type === 'ERROR'),
      120000
    );
    // May complete or cancel depending on race; either must not crash worker
    pass('CANCEL race handled', { type: cancelled.type, code: cancelled.error?.code || null });

    const rgba3 = new Uint8ClampedArray(64 * 64 * 4);
    for (let i = 0; i < rgba3.length; i += 4) {
      rgba3[i] = 200;
      rgba3[i + 1] = 100;
      rgba3[i + 2] = 50;
      rgba3[i + 3] = 255;
    }
    worker.postMessage(
      { type: 'INFER', requestId: 'inf-2', frame: { width: 64, height: 64, rgba: rgba3.buffer } },
      [rgba3.buffer]
    );
    const again = await once(worker, (m) => m.requestId === 'inf-2' && (m.type === 'SUCCESS' || m.type === 'ERROR'));
    if (again.type !== 'SUCCESS') throw new Error('worker unusable after cancel: ' + JSON.stringify(again.error));
    pass('INFER after cancel', { inferMs: again.inferMs });

    worker.postMessage({ type: 'DISPOSE', requestId: 'disp' });
    await once(worker, (m) => m.requestId === 'disp');
    pass('DISPOSE');
  } catch (err) {
    fail('worker-suite', err);
  } finally {
    await worker.terminate();
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(report.ok ? 'PASS' : 'FAIL');
  process.exit(report.ok ? 0 : 1);
}

main();
