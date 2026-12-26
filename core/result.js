/**
 * LumaTrace — standardized enhancement / pipeline result objects.
 */
(function (root, factory) {
  const api = factory();
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * @typedef {object} ProcessingResult
   * @property {boolean} ok
   * @property {object|null} image          Final frame (or null on failure)
   * @property {object[]} steps             Executed / attempted step records
   * @property {object[]} errors
   * @property {object} meta
   */

  /**
   * @param {object} partial
   * @returns {ProcessingResult}
   */
  function createProcessingResult(partial) {
    const input = partial || {};
    return {
      ok: !!input.ok,
      image: input.image || null,
      steps: Array.isArray(input.steps) ? input.steps.slice() : [],
      errors: Array.isArray(input.errors) ? input.errors.slice() : [],
      meta: Object.assign(
        {
          engine: 'lumatrace-enhancement',
          version: 2,
        },
        input.meta || {}
      ),
    };
  }

  function createSuccessResult(image, steps, meta) {
    return createProcessingResult({
      ok: true,
      image: image,
      steps: steps || [],
      errors: [],
      meta: meta,
    });
  }

  function createErrorResult(errors, steps, meta) {
    const list = Array.isArray(errors) ? errors : [errors];
    return createProcessingResult({
      ok: false,
      image: null,
      steps: steps || [],
      errors: list.map(normalizeError),
      meta: meta,
    });
  }

  function normalizeError(err) {
    if (!err) return { message: 'Unknown processing error.' };
    if (typeof err === 'string') return { message: err };
    return {
      message: err.message || String(err),
      code: err.code || undefined,
      methodId: err.methodId || undefined,
      stepIndex: typeof err.stepIndex === 'number' ? err.stepIndex : undefined,
    };
  }

  return {
    createProcessingResult,
    createSuccessResult,
    createErrorResult,
    normalizeError,
  };
});
