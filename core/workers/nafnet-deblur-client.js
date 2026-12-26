/**
 * LumaTrace — main-thread client for the NAFNet deblur worker (Stage 5.2D).
 * One worker, one request in flight. CANCEL during inference terminates the worker
 * (hard cancel); the next request recreates the worker and reloads the model.
 * Independent of the Super-Resolution client.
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

  const DEFAULT_WORKER_URL = '/core/workers/nafnet-deblur.worker.js';
  const DEFAULT_INIT_TIMEOUT_MS = 120000;
  const DEFAULT_REQUEST_TIMEOUT_MS = 600000;

  function clientError(code, message, cause) {
    const err = new Error(message);
    err.code = code;
    if (cause) err.cause = cause;
    return err;
  }

  function createBrowserWorkerFactory(url) {
    const workerUrl = url || DEFAULT_WORKER_URL;
    return function (handlers) {
      const worker = new Worker(workerUrl, { type: 'module', name: 'lumatrace-nafnet-deblur' });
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

  function takeTransferableBuffer(pixels, transferInput) {
    const data = pixels.data;
    const whole = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength;
    if ((pixels.owned || transferInput) && whole && data.buffer instanceof ArrayBuffer) return data.buffer;
    return new Uint8ClampedArray(data).buffer;
  }

  function createNafnetDeblurWorkerClient(options) {
    const opts = options || {};
    const createWorker = opts.createWorker || createBrowserWorkerFactory(opts.workerUrl);
    const initConfig = opts.init || {};
    const initTimeoutMs = opts.initTimeoutMs || DEFAULT_INIT_TIMEOUT_MS;
    const requestTimeoutMs = opts.requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
    const makeFrame =
      opts.createFrameFromBuffer ||
      function (w, h, data) {
        const LT = root.LumaTrace || {};
        if (typeof LT.createFrameFromBuffer === 'function') return LT.createFrameFromBuffer(w, h, data);
        return { kind: 'buffer', width: w, height: h, data: data };
      };
    const prefix = 'naf-' + Math.random().toString(36).slice(2, 8);

    let counter = 0;
    let worker = null;
    let generation = 0;
    let init = null;
    let lastInitInfo = null;
    let active = null;
    const queue = [];
    let disposed = false;
    const stats = {
      workersCreated: 0,
      workersTerminated: 0,
      requestsSent: 0,
      completed: 0,
      cancelled: 0,
      failed: 0,
    };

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
          onWorkerFailure(gen, clientError('WORKER_CRASHED', 'NAFNet worker failed: ' + (err && err.message), err));
        },
        onExit: function (code) {
          onWorkerFailure(gen, clientError('WORKER_EXITED', 'NAFNet worker exited unexpectedly (code ' + code + ').'));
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
      return init.promise;
    }

    function ensureWorker() {
      if (disposed) return Promise.reject(clientError('CLIENT_DISPOSED', 'NAFNet worker client has been disposed.'));
      if (worker && init) return init.promise;
      return spawnWorker();
    }

    function terminateWorker(reasonErr) {
      if (!worker) return;
      try {
        worker.terminate();
      } catch (e) {
        /* ignore */
      }
      worker = null;
      stats.workersTerminated += 1;
      const genDone = generation;
      if (init && !init.settled) {
        init.settled = true;
        clearTimeout(init.timer);
        init.reject(reasonErr || clientError('WORKER_CRASHED', 'NAFNet worker terminated.'));
      }
      init = null;
      if (active && active.generation === genDone) {
        failActive(reasonErr || clientError('WORKER_CRASHED', 'NAFNet worker terminated.'));
      }
    }

    function clearAbortListener(task) {
      if (task && task.signal && task.abortListener) {
        try {
          task.signal.removeEventListener('abort', task.abortListener);
        } catch (e) {
          /* ignore */
        }
        task.abortListener = null;
      }
    }

    function failActive(err) {
      if (!active) return;
      clearTimeout(active.timer);
      const task = active;
      active = null;
      clearAbortListener(task);
      if (err && err.code === 'CANCELLED') stats.cancelled += 1;
      else stats.failed += 1;
      task.reject(err);
      pump();
    }

    function succeedActive(result) {
      if (!active) return;
      clearTimeout(active.timer);
      const task = active;
      active = null;
      clearAbortListener(task);
      stats.completed += 1;
      task.resolve(result);
      pump();
    }

    function onWorkerFailure(gen, err) {
      if (gen !== generation) return;
      terminateWorker(err);
      // reject queued
      while (queue.length) {
        const t = queue.shift();
        t.reject(err);
      }
    }

    function onWorkerMessage(gen, data) {
      if (gen !== generation || !data || typeof data !== 'object') return;
      if (init && data.requestId === init.id) {
        if (data.type === 'SUCCESS' && data.kind === 'INIT') {
          init.settled = true;
          clearTimeout(init.timer);
          lastInitInfo = data.info;
          init.resolve(data.info);
          return;
        }
        if (data.type === 'ERROR') {
          onWorkerFailure(gen, clientError((data.error && data.error.code) || 'WORKER_INIT_FAILED', (data.error && data.error.message) || 'Init failed.'));
          return;
        }
        if (data.type === 'PROGRESS' && typeof init.onProgress === 'function') {
          /* no-op for init progress unless wired */
        }
        return;
      }
      if (!active || data.requestId !== active.id) return;
      if (data.type === 'PROGRESS') {
        if (typeof active.onProgress === 'function') active.onProgress(data);
        return;
      }
      if (data.type === 'SUCCESS' && data.kind === 'DEBLUR') {
        const r = data.result;
        if (r && r.ok && r.image && r.image.buffer) {
          const rgba = new Uint8ClampedArray(r.image.buffer);
          r.image = makeFrame(r.image.width, r.image.height, rgba);
        }
        if (r && r.meta) r.meta.worker = { generation: gen, init: lastInitInfo };
        succeedActive(r);
        return;
      }
      if (data.type === 'ERROR') {
        if (data.result) {
          succeedActive(data.result); // ProcessingResult ok:false (e.g. quality reject)
          return;
        }
        failActive(
          clientError((data.error && data.error.code) || 'NAFNET_FAILED', (data.error && data.error.message) || 'Deblur failed.')
        );
      }
    }

    function pump() {
      if (disposed || active || !queue.length) return;
      const task = queue.shift();
      ensureWorker()
        .then(function () {
          active = task;
          active.generation = generation;
          stats.requestsSent += 1;
          active.timer = setTimeout(function () {
            // Timeout → hard terminate (only way to stop sync WASM)
            const err = clientError('WORKER_TIMEOUT', 'NAFNet request timed out after ' + requestTimeoutMs + 'ms.');
            terminateWorker(err);
            spawnWorker().catch(function () {});
          }, requestTimeoutMs);
          worker.postMessage(
            {
              type: 'DEBLUR',
              requestId: task.id,
              frame: { width: task.width, height: task.height, buffer: task.buffer },
              options: task.options || {},
            },
            [task.buffer]
          );
        })
        .catch(function (err) {
          task.reject(err);
          pump();
        });
    }

    /**
     * Queue a deblur. The source frame is never modified unless transferInput is set.
     * @param {object} frame ImageFrame
     * @param {{onProgress?:Function, signal?:AbortSignal, transferInput?:boolean,
     *   timeoutMs?:number, maxInputPixels?:number}} [options]
     * @returns {{requestId:string, promise:Promise<object>, cancel:()=>boolean} & PromiseLike<object>}
     */
    function deblur(frame, options) {
      const opt = options || {};
      const id = nextId('deblur');
      let resolve;
      let reject;
      const promise = new Promise(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      const handle = {
        requestId: id,
        promise: promise,
        cancel: function () {
          return cancel(id);
        },
        then: function (onFulfilled, onRejected) {
          return promise.then(onFulfilled, onRejected);
        },
        catch: function (onRejected) {
          return promise.catch(onRejected);
        },
        finally: function (onFinally) {
          return promise.finally(onFinally);
        },
      };
      try {
        if (disposed) throw clientError('CLIENT_DISPOSED', 'NAFNet worker client has been disposed.');
        const pixels = readFramePixels(frame);
        const buffer = takeTransferableBuffer(pixels, opt.transferInput === true);
        const task = {
          id: id,
          width: pixels.width,
          height: pixels.height,
          buffer: buffer,
          options: {
            timeoutMs: opt.timeoutMs,
            maxInputPixels: opt.maxInputPixels,
          },
          onProgress: typeof opt.onProgress === 'function' ? opt.onProgress : null,
          signal: opt.signal || null,
          abortListener: null,
          resolve: resolve,
          reject: reject,
          timer: null,
          generation: 0,
        };
        if (task.signal) {
          if (task.signal.aborted) throw clientError('CANCELLED', 'NAFNet request was aborted before it started.');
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
     * Hard cancel: terminate worker during inference. Next call respawns.
     */
    function cancel(requestId) {
      if (active && (!requestId || active.id === requestId)) {
        const id = active.id;
        try {
          worker && worker.postMessage({ type: 'CANCEL', requestId: id });
        } catch (e) {
          /* ignore */
        }
        const err = clientError('CANCELLED', 'NAFNet request was cancelled.');
        terminateWorker(err);
        // Prepare fresh worker for subsequent requests
        if (!disposed) spawnWorker().catch(function () {});
        return true;
      }
      // cancel queued
      for (let i = 0; i < queue.length; i += 1) {
        if (!requestId || queue[i].id === requestId) {
          const t = queue.splice(i, 1)[0];
          clearAbortListener(t);
          stats.cancelled += 1;
          t.reject(clientError('CANCELLED', 'NAFNet request was cancelled.'));
          return true;
        }
      }
      return false;
    }

    function dispose() {
      disposed = true;
      while (queue.length) {
        const t = queue.shift();
        clearAbortListener(t);
        t.reject(clientError('CLIENT_DISPOSED', 'NAFNet worker client has been disposed.'));
      }
      terminateWorker(clientError('CLIENT_DISPOSED', 'NAFNet worker client has been disposed.'));
    }

    function getStats() {
      return Object.assign({}, stats, { generation: generation, ready: !!(worker && init && init.settled) });
    }

    function getState() {
      return Object.assign({ disposed: disposed }, getStats());
    }

    return {
      deblur: deblur,
      cancel: cancel,
      dispose: dispose,
      ensureReady: ensureWorker,
      getStats: getStats,
      getState: getState,
    };
  }

  return {
    createNafnetDeblurWorkerClient: createNafnetDeblurWorkerClient,
  };
});
