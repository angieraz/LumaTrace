/**
 * LumaTrace — local OpenCV.js loader (browser).
 * Supports promise-typed cv exports and classic onRuntimeInitialized.
 * Does not initialize OpenCV more than once.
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

  const DEFAULT_SCRIPT_URL = '/vendor/opencv/opencv.js';
  const DEFAULT_TIMEOUT_MS = 30000;

  let initPromise = null;
  let readyCv = null;
  let lastError = null;
  let state = 'idle'; // idle | loading | ready | error

  function getOpenCvState() {
    return {
      state: state,
      ready: state === 'ready',
      error: lastError,
      hasCv: !!readyCv,
    };
  }

  function getOpenCv() {
    if (state !== 'ready' || !readyCv) {
      throw new Error(
        lastError ||
          'OpenCV is not ready. Call ensureOpenCv() and wait for initialization.'
      );
    }
    return readyCv;
  }

  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      const existing = document.querySelector('script[data-lumatrace-opencv="1"]');
      if (existing) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.async = true;
      script.src = url;
      script.dataset.lumatraceOpencv = '1';
      script.onload = function () {
        resolve();
      };
      script.onerror = function () {
        reject(new Error('Failed to load OpenCV script: ' + url));
      };
      document.head.appendChild(script);
    });
  }

  function waitForRuntime(cvCandidate, timeoutMs) {
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        reject(
          new Error(
            'OpenCV initialization timed out after ' + timeoutMs + 'ms.'
          )
        );
      }, timeoutMs);

      function done(cv) {
        clearTimeout(timer);
        resolve(cv);
      }

      function fail(err) {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }

      try {
        if (!cvCandidate) {
          fail(new Error('window.cv is undefined after script load.'));
          return;
        }
        if (cvCandidate.Mat) {
          done(cvCandidate);
          return;
        }
        if (typeof cvCandidate.then === 'function') {
          cvCandidate.then(done, fail);
          return;
        }
        const prev = cvCandidate.onRuntimeInitialized;
        cvCandidate.onRuntimeInitialized = function () {
          try {
            if (typeof prev === 'function') prev();
          } catch (e) {
            // ignore previous callback errors
          }
          done(cvCandidate);
        };
      } catch (err) {
        fail(err);
      }
    });
  }

  /**
   * @param {{scriptUrl?:string, timeoutMs?:number}} [options]
   * @returns {Promise<object>} resolved OpenCV API (cv)
   */
  function ensureOpenCv(options) {
    if (readyCv) {
      return Promise.resolve(readyCv);
    }
    if (initPromise) {
      return initPromise;
    }

    const scriptUrl =
      (options && options.scriptUrl) ||
      (root.LumaTrace && root.LumaTrace.OPENCV_SCRIPT_URL) ||
      DEFAULT_SCRIPT_URL;
    const timeoutMs =
      (options && options.timeoutMs) || DEFAULT_TIMEOUT_MS;

    state = 'loading';
    lastError = null;

    initPromise = loadScript(scriptUrl)
      .then(function () {
        const candidate =
          typeof root.cv !== 'undefined'
            ? root.cv
            : typeof cv !== 'undefined'
              ? cv
              : null;
        return waitForRuntime(candidate, timeoutMs);
      })
      .then(function (cv) {
        readyCv = cv;
        state = 'ready';
        return cv;
      })
      .catch(function (err) {
        state = 'error';
        lastError = err && err.message ? err.message : String(err);
        initPromise = null;
        throw err;
      });

    return initPromise;
  }

  function resetOpenCvLoaderForTests() {
    initPromise = null;
    readyCv = null;
    lastError = null;
    state = 'idle';
  }

  return {
    OPENCV_SCRIPT_URL: DEFAULT_SCRIPT_URL,
    ensureOpenCv: ensureOpenCv,
    getOpenCv: getOpenCv,
    getOpenCvState: getOpenCvState,
    resetOpenCvLoaderForTests: resetOpenCvLoaderForTests,
  };
});
