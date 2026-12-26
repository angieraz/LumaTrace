/**
 * LumaTrace — sequential enhancement pipeline.
 * Each step receives the previous output and must return a new frame.
 * The original frame is never mutated.
 *
 * Synchronous methods keep the original synchronous contract: runPipeline returns a
 * ProcessingResult. When a method's process() returns a Promise (e.g. worker-backed
 * AI Upscale), runPipeline returns Promise<ProcessingResult> and continues the remaining
 * steps after it settles.
 *
 * Optional method flags:
 *   sourceOnly      — must be the first step (operates on the original source image).
 *   preservesInput  — never mutates its input, so the original need not be cloned for it.
 * process() may report per-step metadata through context.setStepMeta(meta).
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

  function api() {
    return root.LumaTrace || {};
  }

  function isThenable(value) {
    return !!value && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function';
  }

  /**
   * @param {object} originalFrame
   * @param {Array<{methodId:string,params?:object}>} steps
   * @param {{registry:object, context?:object, cloneOriginal?:boolean}} options
   * @returns {object|Promise<object>} ProcessingResult (a Promise if any step is asynchronous)
   */
  function runPipeline(originalFrame, steps, options) {
    const LT = api();
    const registry = options && options.registry;
    const createErrorResult = LT.createErrorResult;
    const createSuccessResult = LT.createSuccessResult;
    const cloneFrame = LT.cloneFrame;
    const describeFrame = LT.describeFrame;

    if (!createErrorResult || !createSuccessResult || !cloneFrame) {
      throw new Error('Pipeline dependencies are missing. Load result.js and image-frame.js first.');
    }
    if (!registry) {
      return createErrorResult('Pipeline requires a method registry.');
    }
    if (!originalFrame) {
      return createErrorResult('Original image frame is required.');
    }
    if (!Array.isArray(steps)) {
      return createErrorResult('Pipeline steps must be an array.');
    }
    if (steps.length === 0) {
      return createErrorResult('Pipeline requires at least one step.');
    }

    const originalSnapshot = describeFrame(originalFrame);
    const firstMethod = steps[0] && typeof steps[0].methodId === 'string' ? registry.get(steps[0].methodId) : null;
    const shouldClone = (!options || options.cloneOriginal !== false) && !(firstMethod && firstMethod.preservesInput === true);
    const executed = [];
    const methodMeta = {};
    const context = Object.assign({}, (options && options.context) || {}, {
      registry: registry,
      original: originalFrame,
    });

    function fail(error, i) {
      const meta = { original: originalSnapshot, abortedAt: i };
      if (Object.keys(methodMeta).length) meta.methodMeta = methodMeta;
      return createErrorResult(Object.assign({ stepIndex: i }, error), executed, meta);
    }

    function acceptOutput(output, inputFrame, methodId, stepRecord) {
      if (!output || !output.width || !output.height) {
        throw new Error('Method "' + methodId + '" returned an invalid frame.');
      }
      if (output === inputFrame) {
        throw new Error('Method "' + methodId + '" must return a new frame and must not reuse the input object.');
      }
      stepRecord.ok = true;
      executed.push(stepRecord);
      return output;
    }

    function runFrom(start, current) {
      for (let i = start; i < steps.length; i++) {
        const step = steps[i] || {};
        const methodId = step.methodId;
        const stepRecord = {
          index: i,
          methodId: methodId || null,
          ok: false,
          params: null,
          error: null,
        };

        if (!methodId || typeof methodId !== 'string') {
          stepRecord.error = 'Step is missing methodId.';
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'INVALID_STEP' }, i);
        }

        const method = registry.get(methodId);
        if (!method) {
          stepRecord.error = 'Unknown method: ' + methodId;
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'UNKNOWN_METHOD', methodId: methodId }, i);
        }

        if (method.sourceOnly === true && i !== 0) {
          stepRecord.error = 'Method "' + methodId + '" processes the original source image and must be the first step.';
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'INVALID_STEP', methodId: methodId }, i);
        }

        const imageInfo = describeFrame(current);
        const compatibility = registry.isCompatible(methodId, imageInfo);
        if (!compatibility.ok) {
          stepRecord.error = compatibility.reason || 'Method is incompatible with the image.';
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'INCOMPATIBLE', methodId: methodId }, i);
        }

        const validation = method.validateParams.call(method, step.params || {});
        if (!validation.ok) {
          stepRecord.error = (validation.errors || ['Invalid parameters.']).join(' ');
          stepRecord.params = step.params || {};
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'INVALID_PARAMS', methodId: methodId }, i);
        }

        stepRecord.params = validation.params;
        const inputFrame = current;
        context.stepIndex = i;
        context.setStepMeta = function (meta) {
          stepRecord.meta = meta;
          methodMeta[methodId] = meta;
        };

        let output;
        try {
          output = method.process.call(method, inputFrame, validation.params, context);
          if (!isThenable(output)) current = acceptOutput(output, inputFrame, methodId, stepRecord);
        } catch (err) {
          stepRecord.error = err && err.message ? err.message : String(err);
          executed.push(stepRecord);
          return fail({ message: stepRecord.error, code: 'PROCESS_FAILED', methodId: methodId }, i);
        }

        if (isThenable(output)) {
          const index = i;
          return Promise.resolve(output).then(
            function (asyncOutput) {
              let next;
              try {
                next = acceptOutput(asyncOutput, inputFrame, methodId, stepRecord);
              } catch (err) {
                stepRecord.error = err.message;
                executed.push(stepRecord);
                return fail({ message: stepRecord.error, code: 'PROCESS_FAILED', methodId: methodId }, index);
              }
              return runFrom(index + 1, next);
            },
            function (err) {
              stepRecord.error = err && err.message ? err.message : String(err);
              executed.push(stepRecord);
              // Asynchronous methods report specific codes (CANCELLED, WORKER_*, SR_*, …).
              const code = err && typeof err.code === 'string' ? err.code : 'PROCESS_FAILED';
              return fail({ message: stepRecord.error, code: code, methodId: methodId }, index);
            }
          );
        }
      }

      const meta = {
        original: originalSnapshot,
        stepCount: executed.length,
        methodIds: executed.map((s) => s.methodId),
      };
      if (Object.keys(methodMeta).length) meta.methodMeta = methodMeta;
      return createSuccessResult(current, executed, meta);
    }

    return runFrom(0, shouldClone ? cloneFrame(originalFrame) : originalFrame);
  }

  return {
    runPipeline,
  };
});
