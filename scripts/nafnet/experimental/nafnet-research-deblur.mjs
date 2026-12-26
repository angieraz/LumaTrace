/**
 * Stage 5.5D — research-only full-frame NAFNet runner.
 * Same preprocess / pad×16 / session.run / crop / quality gates / clamp as production,
 * but allows inputs above the production HARD_MAX (384×384 area) for benchmarking only.
 * Production adapter limits are not modified on disk.
 */
export const RESEARCH_HARD_MAX_PIXELS = 1024 * 1024;

function now() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

/**
 * Install override on LT.deblurImageFrame / Direct so the existing Worker host can run
 * oversized full-frame jobs. Call once after loading the production adapter in a research Worker.
 *
 * @param {object} LT
 * @param {number} [researchMaxPixels]
 */
export function installResearchDeblurOverride(LT, researchMaxPixels) {
  const maxCap = researchMaxPixels || RESEARCH_HARD_MAX_PIXELS;

  async function researchPipeline(frame, options) {
    const opts = options || {};
    const maxPixels = Math.min(opts.maxInputPixels || maxCap, maxCap);
    const steps = [];
    const tAll0 = now();

    try {
      if (!frame || typeof frame !== 'object') {
        return LT.createErrorResult({ code: 'INVALID_INPUT', message: 'An ImageFrame is required.' }, steps);
      }
      const width = frame.width;
      const height = frame.height;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        return LT.createErrorResult(
          { code: 'INVALID_INPUT', message: 'ImageFrame width and height must be positive integers.' },
          steps
        );
      }
      const pixels = LT.getFramePixels(frame);
      if (!pixels.data || pixels.data.length !== width * height * 4) {
        return LT.createErrorResult(
          { code: 'INVALID_INPUT', message: 'RGBA buffer length mismatch for ' + width + 'x' + height },
          steps
        );
      }
      if (width * height > maxPixels) {
        return LT.createErrorResult(
          {
            code: 'INPUT_TOO_LARGE',
            message: 'Research input ' + width + 'x' + height + ' exceeds ' + maxPixels + ' pixels.',
          },
          steps
        );
      }

      const rgbaCopy = new Uint8ClampedArray(pixels.data);
      const sessionOpts = opts.session || {};
      const ort = await LT.ensureNafnetOrtRuntime(sessionOpts.runtime || {});
      const session = await LT.ensureNafnetSession(sessionOpts);
      const state = LT.getNafnetDeblurState();

      const tPre0 = now();
      const inputNchw = LT.rgbaToNchw(rgbaCopy, width, height);
      const prepared = LT.padNchwZero(inputNchw, height, width, LT.NAFNET_MODEL.padderSize);
      const preprocessMs = now() - tPre0;
      steps.push({
        stage: 'preprocess',
        ms: preprocessMs,
        padH: prepared.padH,
        padW: prepared.padW,
        padded: prepared.dims.slice(),
      });

      let rawPadded = null;
      let rawCropped = null;
      const tInf0 = now();
      const feeds = {
        [LT.NAFNET_MODEL.inputName]: new ort.Tensor('float32', prepared.data, prepared.dims),
      };
      const timeoutMs = opts.timeoutMs || 600000;
      const outMap = await Promise.race([
        session.run(feeds),
        new Promise((_, reject) => {
          setTimeout(() => {
            const err = new Error('NAFNet research inference timed out after ' + timeoutMs + 'ms');
            err.code = 'NAFNET_TIMEOUT';
            reject(err);
          }, timeoutMs);
        }),
      ]);
      const outTensor = outMap[LT.NAFNET_MODEL.outputName];
      if (!outTensor || !outTensor.data) {
        return LT.createErrorResult(
          { code: 'NAFNET_INVALID_OUTPUT', message: 'Missing model output tensor.' },
          steps,
          { durationMs: now() - tAll0, research: true }
        );
      }
      rawPadded = outTensor.data instanceof Float32Array ? outTensor.data : new Float32Array(outTensor.data);
      if (outTensor.dims.join(',') !== prepared.dims.join(',')) {
        return LT.createErrorResult(
          {
            code: 'NAFNET_INVALID_OUTPUT',
            message: 'Output dims ' + outTensor.dims + ' != padded input ' + prepared.dims,
          },
          steps,
          { durationMs: now() - tAll0, research: true }
        );
      }
      rawCropped = LT.cropNchw(rawPadded, prepared.dims[2], prepared.dims[3], prepared.origH, prepared.origW);
      const inferenceMs = now() - tInf0;

      const tPost0 = now();
      const gateEval = LT.evaluateNafnetQualityGates(rawCropped, {
        height,
        width,
        inputNchw,
      });
      steps.push({ stage: 'quality_gates', decision: gateEval.decision, gates: gateEval.gates });

      const finiteOk = gateEval.gates.every((g) => g.gate !== 'A_finite' || g.ok);
      const metaBase = {
        methodId: 'ai-deblur-nafnet-gopro-w32',
        modelId: LT.NAFNET_MODEL.id,
        modelSha256: state.sessionInfo && state.sessionInfo.sha256,
        originalSize: [width, height],
        durationMs: now() - tAll0,
        preprocessMs,
        inferenceMs,
        executionProviders: (state.sessionInfo && state.sessionInfo.executionProviders) || ['wasm'],
        padding: { padH: prepared.padH, padW: prepared.padW },
        qualityGates: gateEval,
        clipping: {
          clipPct: gateEval.analysis.clipPct,
          min: gateEval.analysis.min,
          max: gateEval.analysis.max,
          maxAbs: gateEval.analysis.maxAbs,
          below0: gateEval.analysis.below0,
          above1: gateEval.analysis.above1,
        },
        research: true,
        researchMaxPixels: maxCap,
        finiteOk,
      };

      if (!gateEval.accepted) {
        metaBase.outputSize = null;
        metaBase.postprocessMs = now() - tPost0;
        rawPadded = null;
        rawCropped = null;
        return LT.createErrorResult(
          {
            code: 'NAFNET_QUALITY_REJECTED',
            message: 'NAFNet output rejected by quality gates: ' + gateEval.decision,
          },
          steps,
          metaBase
        );
      }

      const outRgba = LT.nchwToRgbaClamped(rawCropped, width, height, rgbaCopy);
      const outFrame = LT.createFrameFromBuffer(width, height, outRgba);
      metaBase.outputSize = [width, height];
      metaBase.postprocessMs = now() - tPost0;
      metaBase.qualityNote =
        'Quality gates are numerical safety checks only; they do not guarantee visual improvement.';
      rawPadded = null;
      rawCropped = null;
      return LT.createSuccessResult(
        outFrame,
        steps.concat([{ stage: 'postprocess', ms: metaBase.postprocessMs }]),
        metaBase
      );
    } catch (err) {
      return LT.createErrorResult(
        {
          code: (err && err.code) || 'NAFNET_FAILED',
          message: err && err.message ? err.message : String(err),
        },
        steps,
        { durationMs: now() - tAll0, research: true }
      );
    }
  }

  LT.deblurImageFrameDirect = researchPipeline;
  LT.deblurImageFrame = researchPipeline;
  return { maxCap };
}
