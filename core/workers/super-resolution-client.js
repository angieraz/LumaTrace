/**
 * LumaTrace — main-thread client for the Real-ESRGAN ×4 worker (Stage 4.2C).
 * One worker, one request in flight, lazy worker creation, unique request ids.
 * Cancellation is cooperative between tiles (model stays loaded) with worker termination as
 * the fallback after cancelGraceMs, or immediately with { hard: true }. Request timeouts
 * always terminate (the only way to stop a tile's synchronous WASM inference); the next
 * request transparently recreates the worker and reloads the model.
 * Messages from a terminated worker generation are ignored, so stale results never resolve.
 *
 * Resolution contract:
 *   resolves  ProcessingResult (ok=true with a buffer ImageFrame, or ok=false from the adapter)
 *   rejects   Error with code CANCELLED | WORKER_TIMEOUT | WORKER_CRASHED | WORKER_EXITED |
 *             WORKER_INIT_FAILED | CLIENT_DISPOSED | INVALID_INPUT | INVALID_MESSAGE
 */
(function (root, factory) {
  const api = factory(root);
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const DEFAULT_WORKER_URL = '/core/workers/super-resolution.worker.js';
  const DEFAULT_INIT_TIMEOUT_MS = 60000;
  const DEFAULT_REQUEST_TIMEOUT_MS = 600000;
  const DEFAULT_CANCEL_GRACE_MS = 3000;
  const RESPONSE_TYPES = ['PROGRESS', 'SUCCESS', 'ERROR'];
  const PROGRESS_FIELDS = ['stage', 'totalTiles', 'completedTiles', 'currentTile', 'percent'];

  function clientError(code, message, cause) {
    const err = new Error(message);
    err.code = code;
    if (cause) err.cause = cause;
    return err;
  }

  /**
   * Browser factory: dedicated module Worker.
   * @returns {(handlers:{onMessage:Function,onError:Function,onExit:Function})=>{postMessage:Function,terminate:Function}}
   */
  function createBrowserWorkerFactory(url) {
    const workerUrl = url || DEFAULT_WORKER_URL;
    return function (handlers) {
      const worker = new Worker(workerUrl, { type: 'module', name: 'lumatrace-super-resolution' });
      worker.onmessage = function (event) {
        handlers.onMessage(event.data);
      };
      worker.onerror = function (event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        handlers.onError(new Error((event && event.message) || 'Worker failed to load or threw an uncaught error.'));
      };
      worker.onmessageerror = function () {
        handlers.onError(new Error('Worker message could not be deserialized.'));
      };
      return {
        postMessage: function (message, transfer) {
          worker.postMessage(message, transfer || []);
        },
        terminate: function () {
          worker.terminate();
        },
      };
    };
  }

  function readFramePixels(frame) {
    if (!frame || typeof frame !== 'object') throw clientError('INVALID_INPUT', 'An ImageFrame is required.');
    const w = frame.width;
    const h = frame.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
      throw clientError('INVALID_INPUT', 'ImageFrame width and height must be positive integers.');
    }
    let data;
    let owned = false;
    if (frame.kind === 'buffer') {
      data = frame.data;
    } else if (frame.kind === 'canvas' && frame.canvas) {
      data = frame.canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
      owned = true;
    } else {
      throw clientError('INVALID_INPUT', 'Unknown ImageFrame kind: ' + frame.kind);
    }
    if (!(data instanceof Uint8ClampedArray || data instanceof Uint8Array) || data.length !== w * h * 4) {
      throw clientError('INVALID_INPUT', 'ImageFrame RGBA buffer does not match ' + w + 'x' + h + 'x4.');
    }
    return { width: w, height: h, data: data, owned: owned };
  }

  /**
   * Returns an ArrayBuffer that may be transferred. Canvas reads are already private copies.
   * Buffer frames are copied unless transferInput is set (which detaches the caller's buffer).
   */
  function takeTransferableBuffer(pixels, transferInput) {
    const data = pixels.data;
    const whole = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength;
    if ((pixels.owned || transferInput) && whole && data.buffer instanceof ArrayBuffer) return data.buffer;
    return new Uint8ClampedArray(data).buffer;
  }

  /**
   * @param {{createWorker?:Function, workerUrl?:string, init?:object, initTimeoutMs?:number,
   *   requestTimeoutMs?:number, cancelGraceMs?:number, createFrameFromBuffer?:Function}} [options]
   */
  function createSuperResolutionWorkerClient(options) {
    const opts = options || {};
    const createWorker = opts.createWorker || createBrowserWorkerFactory(opts.workerUrl);
    const initConfig = opts.init || {};
    const initTimeoutMs = opts.initTimeoutMs || DEFAULT_INIT_TIMEOUT_MS;
    const requestTimeoutMs = opts.requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
    const cancelGraceMs = opts.cancelGraceMs === undefined ? DEFAULT_CANCEL_GRACE_MS : opts.cancelGraceMs;
    const makeFrame =
      opts.createFrameFromBuffer ||
      function (w, h, data) {
        const LT = root.LumaTrace || {};
        if (typeof LT.createFrameFromBuffer === 'function') return LT.createFrameFromBuffer(w, h, data);
        return { kind: 'buffer', width: w, height: h, data: data };
      };
    const prefix = 'sr-' + Math.random().toString(36).slice(2, 8);

    let counter = 0;
    let worker = null;
    let generation = 0;
    let init = null; // { id, promise, resolve, reject, timer, settled }
    let lastInitInfo = null;
    let active = null; // task
    let draining = null; // { id, timer } — cancelled request the worker is still finishing
    const queue = [];
    let disposed = false;
    const stats = {
      workersCreated: 0,
      workersTerminated: 0,
      requestsSent: 0,
      completed: 0,
      cancelled: 0,
      cooperativeCancels: 0,
      cancelFallbacks: 0,
      failed: 0,
    };

    function endDraining(cooperative) {
      if (!draining) return;
      clearTimeout(draining.timer);
      draining = null;
      if (cooperative) stats.cooperativeCancels += 1;
    }

    function nextId(kind) {
      counter += 1;
      return prefix + '-' + kind + '-' + counter;
    }

    function spawnWorker() {
      generation += 1;
      const gen = generation;
      worker = createWorker({
        onMessage: function (data) {
          onWorkerMessage(gen, data);
        },
        onError: function (err) {
          onWorkerFailure(gen, clientError('WORKER_CRASHED', 'Super-resolution worker failed: ' + (err && err.message), err));
        },
        onExit: function (code) {
          onWorkerFailure(gen, clientError('WORKER_EXITED', 'Super-resolution worker exited unexpectedly (code ' + code + ').'));
        },
      });
      stats.workersCreated += 1;

      const id = nextId('init');
      let resolve;
      let reject;
      const promise = new Promise(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      promise.catch(function () {});
      init = { id: id, promise: promise, resolve: resolve, reject: reject, settled: false, timer: null };
      init.timer = setTimeout(function () {
        onWorkerFailure(gen, clientError('WORKER_INIT_FAILED', 'Worker initialization timed out after ' + initTimeoutMs + 'ms.'));
      }, initTimeoutMs);
      worker.postMessage({ type: 'INIT', requestId: id, config: initConfig });
    }

    function ensureWorker() {
      if (disposed) throw clientError('CLIENT_DISPOSED', 'Super-resolution client has been disposed.');
      if (!worker) spawnWorker();
    }

    function settleInit(ok, value) {
      if (!init || init.settled) return;
      init.settled = true;
      init.ok = ok;
      clearTimeout(init.timer);
      if (ok) init.resolve(value);
      else init.reject(value);
    }

    function terminateWorker(reason) {
      if (!worker) return;
      const w = worker;
      worker = null;
      generation += 1;
      stats.workersTerminated += 1;
      endDraining(false);
      settleInit(false, reason || clientError('WORKER_TERMINATED', 'Worker terminated.'));
      init = null;
      try {
        w.terminate();
      } catch (e) {
        // already gone
      }
    }

    function finishTask(task, ok, value) {
      if (task.done) return;
      task.done = true;
      clearTimeout(task.timer);
      task.buffer = null;
      if (task.signal && task.abortListener) task.signal.removeEventListener('abort', task.abortListener);
      if (active === task) active = null;
      if (ok) task.resolve(value);
      else task.reject(value);
    }

    function onWorkerFailure(gen, err) {
      if (gen !== generation) return;
      terminateWorker(err);
      if (active) {
        stats.failed += 1;
        finishTask(active, false, err);
      }
      pump();
    }

    function validResponse(msg) {
      return (
        msg && typeof msg === 'object' && RESPONSE_TYPES.indexOf(msg.type) !== -1 &&
        (msg.requestId === null || typeof msg.requestId === 'string')
      );
    }

    function toError(payload, fallback) {
      const e = (payload && payload.error) || {};
      return clientError(e.code || fallback, e.message || 'Super-resolution worker error.');
    }

    function onWorkerMessage(gen, msg) {
      if (gen !== generation) return;
      if (!validResponse(msg)) {
        onWorkerFailure(gen, clientError('INVALID_MESSAGE', 'Worker sent an invalid message.'));
        return;
      }
      if (init && msg.requestId === init.id) {
        if (msg.type === 'SUCCESS') {
          lastInitInfo = msg.info || null;
          settleInit(true, msg.info);
        } else if (msg.type === 'ERROR') {
          const cause = toError(msg, 'WORKER_INIT_FAILED');
          const err = clientError('WORKER_INIT_FAILED', cause.message, cause);
          err.causeCode = cause.code;
          onWorkerFailure(gen, err);
        }
        return;
      }
      if (draining && msg.requestId === draining.id) {
        if (msg.type !== 'PROGRESS') {
          endDraining(true);
          pump();
        }
        return;
      }
      const task = active;
      if (!task || msg.requestId !== task.id) return;
      if (msg.type === 'PROGRESS') {
        if (task.onProgress) {
          const progress = { requestId: task.id };
          for (const key of PROGRESS_FIELDS) if (msg[key] !== undefined) progress[key] = msg[key];
          try {
            task.onProgress(progress);
          } catch (e) {
            // listener errors are ignored
          }
        }
        return;
      }
      if (msg.type === 'SUCCESS') {
        const r = msg.result;
        const img = r && r.image;
        if (!img || !(img.buffer instanceof ArrayBuffer) || img.buffer.byteLength !== img.width * img.height * 4) {
          stats.failed += 1;
          finishTask(task, false, clientError('INVALID_MESSAGE', 'Worker returned an invalid image payload.'));
          pump();
          return;
        }
        const frame = makeFrame(img.width, img.height, new Uint8ClampedArray(img.buffer));
        const result = Object.assign({}, r, { image: frame });
        if (msg.worker) result.meta = Object.assign({}, result.meta, { worker: msg.worker });
        stats.completed += 1;
        finishTask(task, true, result);
        pump();
        return;
      }
      if (msg.result && msg.result.ok === false) {
        stats.failed += 1;
        finishTask(task, true, msg.result);
      } else {
        stats.failed += 1;
        finishTask(task, false, toError(msg, 'SR_FAILED'));
      }
      pump();
    }

    function pump() {
      if (active || draining || disposed || !queue.length) return;
      const task = queue.shift();
      try {
        ensureWorker();
      } catch (err) {
        finishTask(task, false, err);
        pump();
        return;
      }
      active = task;
      const gen = generation;
      task.timer = setTimeout(function () {
        if (active !== task) return;
        stats.failed += 1;
        terminateWorker(clientError('WORKER_TIMEOUT', 'Request timed out.'));
        finishTask(task, false, clientError('WORKER_TIMEOUT', 'Super-resolution request ' + task.id + ' exceeded ' + task.timeoutMs + 'ms; worker terminated.'));
        pump();
      }, task.timeoutMs);
      const buffer = task.buffer;
      task.buffer = null;
      stats.requestsSent += 1;
      try {
        worker.postMessage(
          {
            type: 'UPSCALE',
            requestId: task.id,
            frame: { width: task.width, height: task.height, buffer: buffer },
            options: task.workerOptions,
          },
          [buffer]
        );
      } catch (err) {
        onWorkerFailure(gen, clientError('WORKER_CRASHED', 'Could not post request to worker: ' + err.message, err));
      }
    }

    /**
     * Initialize (or reuse) the worker and model without processing an image.
     * @returns {Promise<object>} model/session info
     */
    function initialize() {
      ensureWorker();
      return init.promise;
    }

    /**
     * Queue a ×4 upscale. The source frame is never modified unless transferInput is set.
     * @param {object} frame ImageFrame
     * @param {{onProgress?:Function, signal?:AbortSignal, transferInput?:boolean,
     *   timeoutMs?:number, inferenceTimeoutMs?:number, maxInputPixels?:number,
     *   tileSize?:number, tileOverlap?:number}} [options]
     * @returns {{requestId:string, promise:Promise<object>, cancel:(o?:{hard?:boolean})=>boolean}}
     */
    function upscale(frame, options) {
      const o = options || {};
      const id = nextId('upscale');
      let resolve;
      let reject;
      const promise = new Promise(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      const handle = {
        requestId: id,
        promise: promise,
        cancel: function (cancelOptions) {
          return cancel(id, cancelOptions);
        },
      };
      try {
        if (disposed) throw clientError('CLIENT_DISPOSED', 'Super-resolution client has been disposed.');
        const pixels = readFramePixels(frame);
        const workerOptions = {};
        if (o.inferenceTimeoutMs !== undefined) workerOptions.timeoutMs = o.inferenceTimeoutMs;
        if (o.maxInputPixels !== undefined) workerOptions.maxInputPixels = o.maxInputPixels;
        if (o.tileSize !== undefined) workerOptions.tileSize = o.tileSize;
        if (o.tileOverlap !== undefined) workerOptions.tileOverlap = o.tileOverlap;
        const task = {
          id: id,
          width: pixels.width,
          height: pixels.height,
          buffer: takeTransferableBuffer(pixels, o.transferInput === true),
          workerOptions: workerOptions,
          timeoutMs: o.timeoutMs || requestTimeoutMs,
          onProgress: typeof o.onProgress === 'function' ? o.onProgress : null,
          signal: o.signal || null,
          abortListener: null,
          resolve: resolve,
          reject: reject,
          done: false,
          timer: null,
        };
        if (task.signal) {
          if (task.signal.aborted) throw clientError('CANCELLED', 'Request was aborted before it started.');
          task.abortListener = function () {
            cancel(id);
          };
          task.signal.addEventListener('abort', task.abortListener);
        }
        queue.push(task);
        pump();
      } catch (err) {
        reject(err);
      }
      return handle;
    }

    /**
     * Cancel a queued or running request. The promise rejects with CANCELLED immediately.
     * A running request is cancelled cooperatively: the worker stops before its next tile and
     * keeps the loaded model. If it has not acknowledged within cancelGraceMs (a tile still
     * computing), or when { hard: true } is passed, the worker is terminated and recreated
     * on the next request.
     * @param {string} requestId
     * @param {{hard?:boolean}} [cancelOptions]
     * @returns {boolean} true if a pending request was cancelled
     */
    function cancel(requestId, cancelOptions) {
      const idx = queue.findIndex(function (t) {
        return t.id === requestId;
      });
      if (idx !== -1) {
        const task = queue.splice(idx, 1)[0];
        stats.cancelled += 1;
        finishTask(task, false, clientError('CANCELLED', 'Request ' + requestId + ' was cancelled before it started.'));
        return true;
      }
      if (active && active.id === requestId) {
        const task = active;
        stats.cancelled += 1;
        let posted = false;
        if (worker) {
          try {
            worker.postMessage({ type: 'CANCEL', requestId: requestId });
            posted = true;
          } catch (e) {
            posted = false;
          }
        }
        const hard = (cancelOptions && cancelOptions.hard === true) || !posted || !(cancelGraceMs > 0);
        if (hard) {
          terminateWorker(clientError('CANCELLED', 'Worker terminated to cancel ' + requestId + '.'));
          finishTask(task, false, clientError('CANCELLED', 'Request ' + requestId + ' was cancelled; worker terminated.'));
          pump();
          return true;
        }
        finishTask(task, false, clientError('CANCELLED', 'Request ' + requestId + ' was cancelled.'));
        draining = {
          id: requestId,
          timer: setTimeout(function () {
            if (!draining || draining.id !== requestId) return;
            stats.cancelFallbacks += 1;
            terminateWorker(clientError('CANCELLED', 'Worker did not stop within ' + cancelGraceMs + 'ms; terminated.'));
            pump();
          }, cancelGraceMs),
        };
        return true;
      }
      return false;
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      const err = clientError('CLIENT_DISPOSED', 'Super-resolution client has been disposed.');
      terminateWorker(err);
      while (queue.length) finishTask(queue.shift(), false, err);
      if (active) finishTask(active, false, err);
    }

    function getState() {
      return {
        workerAlive: !!worker,
        generation: generation,
        initialized: !!(init && init.ok),
        activeRequestId: active ? active.id : null,
        drainingRequestId: draining ? draining.id : null,
        queued: queue.length,
        disposed: disposed,
        lastInitInfo: lastInitInfo,
        stats: Object.assign({}, stats),
      };
    }

    return {
      initialize: initialize,
      upscale: upscale,
      cancel: cancel,
      dispose: dispose,
      getState: getState,
    };
  }

  return {
    SR_WORKER_URL: DEFAULT_WORKER_URL,
    createBrowserWorkerFactory: createBrowserWorkerFactory,
    createSuperResolutionWorkerClient: createSuperResolutionWorkerClient,
  };
});
