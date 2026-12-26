/**
 * LumaTrace — NAFNet raw-output quality gates (Stage 5.2D).
 *
 * Thresholds for Gate B are calibrated from docs/research/nafnet-quality/results.json
 * (Stage 5.2C), separating 74 stable runs from 12 catastrophic / high-clip cases:
 *   OK  clipPct max ≈ 14.7%, maxAbs max ≈ 1.23
 *   BAD clipPct min ≈ 71.1%, maxAbs min ≈ 7.05
 * Reject thresholds sit in the gap with conservative margin.
 *
 * Gate C residual / distribution metrics are DIAGNOSTIC-ONLY: the stored benchmark did not
 * record input/output mean-std residuals, so inventing reject cutoffs would be unscientific.
 *
 * Passing these gates does NOT guarantee visual improvement — only numerical safety.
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
   * Evidence-backed reject thresholds (Stage 5.2C).
   * Do not tighten against the known catastrophic regression IDs used in tests.
   */
  const NAFNET_GATE_THRESHOLDS = Object.freeze({
    source: 'docs/research/nafnet-quality/results.json (2026-12-08 Stage 5.2C)',
    // Gate B
    maxClipPct: 25,
    evidenceOkMaxClipPct: 14.7024,
    evidenceBadMinClipPct: 71.1238,
    maxAbsValue: 2.5,
    evidenceOkMaxAbs: 1.22927,
    evidenceBadMinAbs: 7.047167,
    // Soft warning (still accept) when clip is elevated but below reject
    warnClipPct: 10,
    warnMaxAbs: 1.15,
  });

  function gateResult(partial) {
    return {
      gate: partial.gate,
      decision: partial.decision, // 'accepted' | 'rejected' | 'warning' | 'diagnostic'
      reason: partial.reason || '',
      measured: partial.measured || null,
      threshold: partial.threshold != null ? partial.threshold : null,
      meta: partial.meta || {},
    };
  }

  /**
   * Analyze raw NCHW float32 RGB (unclamped) of shape [1,3,H,W] flattened to 3*H*W.
   */
  function analyzeNafnetRawOutput(nchw, height, width) {
    const plane = height * width;
    const total = 3 * plane;
    const analysis = {
      height: height,
      width: width,
      channels: 3,
      length: nchw ? nchw.length : 0,
      expectedLength: total,
      nan: 0,
      posInf: 0,
      negInf: 0,
      below0: 0,
      above1: 0,
      clipCount: 0,
      clipPct: 0,
      min: Infinity,
      max: -Infinity,
      maxAbs: 0,
      mean: 0,
      std: 0,
      channels: [
        { name: 'R', below0: 0, above1: 0, min: Infinity, max: -Infinity, mean: 0 },
        { name: 'G', below0: 0, above1: 0, min: Infinity, max: -Infinity, mean: 0 },
        { name: 'B', below0: 0, above1: 0, min: Infinity, max: -Infinity, mean: 0 },
      ],
      valid: true,
      invalidReason: null,
    };

    if (!(nchw instanceof Float32Array)) {
      analysis.valid = false;
      analysis.invalidReason = 'Output is not a Float32Array.';
      return analysis;
    }
    if (!Number.isInteger(height) || !Number.isInteger(width) || height < 1 || width < 1) {
      analysis.valid = false;
      analysis.invalidReason = 'Invalid spatial dimensions.';
      return analysis;
    }
    if (nchw.length !== total) {
      analysis.valid = false;
      analysis.invalidReason = 'Output length ' + nchw.length + ' != ' + total + '.';
      return analysis;
    }

    let sum = 0;
    let finite = 0;
    for (let c = 0; c < 3; c += 1) {
      let cSum = 0;
      let cFinite = 0;
      const base = c * plane;
      for (let i = 0; i < plane; i += 1) {
        const v = nchw[base + i];
        if (Number.isNaN(v)) {
          analysis.nan += 1;
          continue;
        }
        if (v === Infinity) {
          analysis.posInf += 1;
          continue;
        }
        if (v === -Infinity) {
          analysis.negInf += 1;
          continue;
        }
        finite += 1;
        cFinite += 1;
        sum += v;
        cSum += v;
        if (v < analysis.min) analysis.min = v;
        if (v > analysis.max) analysis.max = v;
        const abs = v < 0 ? -v : v;
        if (abs > analysis.maxAbs) analysis.maxAbs = abs;
        if (v < analysis.channels[c].min) analysis.channels[c].min = v;
        if (v > analysis.channels[c].max) analysis.channels[c].max = v;
        if (v < 0) {
          analysis.below0 += 1;
          analysis.channels[c].below0 += 1;
          analysis.clipCount += 1;
        } else if (v > 1) {
          analysis.above1 += 1;
          analysis.channels[c].above1 += 1;
          analysis.clipCount += 1;
        }
      }
      analysis.channels[c].mean = cFinite ? cSum / cFinite : null;
    }
    analysis.mean = finite ? sum / finite : null;
    analysis.clipPct = (analysis.clipCount / total) * 100;

    if (finite > 0) {
      let varSum = 0;
      for (let i = 0; i < total; i += 1) {
        const v = nchw[i];
        if (!Number.isFinite(v)) continue;
        const d = v - analysis.mean;
        varSum += d * d;
      }
      analysis.std = Math.sqrt(varSum / finite);
    }

    if (analysis.nan || analysis.posInf || analysis.negInf) {
      analysis.valid = false;
      analysis.invalidReason = 'Non-finite values present.';
    }
    return analysis;
  }

  /**
   * Optional input NCHW for Gate C diagnostics (same spatial size).
   */
  function analyzeResidual(inputNchw, outputNchw, height, width) {
    const plane = height * width;
    const total = 3 * plane;
    const out = {
      available: false,
      meanAbsDiff: null,
      maxAbsDiff: null,
      meanInput: null,
      stdInput: null,
      meanOutput: null,
      stdOutput: null,
      meanDiff: null,
      ratioStd: null,
    };
    if (!(inputNchw instanceof Float32Array) || inputNchw.length !== total) return out;
    if (!(outputNchw instanceof Float32Array) || outputNchw.length !== total) return out;
    out.available = true;
    let sumIn = 0;
    let sumOut = 0;
    let sumAbs = 0;
    let sumDiff = 0;
    let maxAbs = 0;
    for (let i = 0; i < total; i += 1) {
      const a = inputNchw[i];
      const b = outputNchw[i];
      sumIn += a;
      sumOut += b;
      const d = b - a;
      sumDiff += d;
      const ad = d < 0 ? -d : d;
      sumAbs += ad;
      if (ad > maxAbs) maxAbs = ad;
    }
    out.meanInput = sumIn / total;
    out.meanOutput = sumOut / total;
    out.meanDiff = sumDiff / total;
    out.meanAbsDiff = sumAbs / total;
    out.maxAbsDiff = maxAbs;
    let varIn = 0;
    let varOut = 0;
    for (let i = 0; i < total; i += 1) {
      const di = inputNchw[i] - out.meanInput;
      const dout = outputNchw[i] - out.meanOutput;
      varIn += di * di;
      varOut += dout * dout;
    }
    out.stdInput = Math.sqrt(varIn / total);
    out.stdOutput = Math.sqrt(varOut / total);
    out.ratioStd = out.stdInput > 1e-8 ? out.stdOutput / out.stdInput : null;
    return out;
  }

  /**
   * @param {Float32Array} rawNchw
   * @param {{height:number,width:number,inputNchw?:Float32Array,thresholds?:object}} options
   * @returns {{decision:'accepted'|'rejected'|'warning', gates:object[], analysis:object, residual:object, thresholds:object}}
   */
  function evaluateNafnetQualityGates(rawNchw, options) {
    const opts = options || {};
    const height = opts.height;
    const width = opts.width;
    const thr = Object.assign({}, NAFNET_GATE_THRESHOLDS, opts.thresholds || {});
    const analysis = analyzeNafnetRawOutput(rawNchw, height, width);
    const residual = analyzeResidual(opts.inputNchw, rawNchw, height, width);
    const gates = [];

    // Gate A — Numerical integrity (hard reject)
    if (!analysis.valid) {
      gates.push(
        gateResult({
          gate: 'A_numerical_integrity',
          decision: 'rejected',
          reason: analysis.invalidReason || 'Invalid output tensor.',
          measured: {
            length: analysis.length,
            expectedLength: analysis.expectedLength,
            nan: analysis.nan,
            posInf: analysis.posInf,
            negInf: analysis.negInf,
          },
          threshold: null,
          meta: { channels: 3, height: height, width: width },
        })
      );
    } else if (analysis.nan || analysis.posInf || analysis.negInf) {
      gates.push(
        gateResult({
          gate: 'A_numerical_integrity',
          decision: 'rejected',
          reason: 'Non-finite values in raw output.',
          measured: { nan: analysis.nan, posInf: analysis.posInf, negInf: analysis.negInf },
          threshold: 0,
        })
      );
    } else {
      gates.push(
        gateResult({
          gate: 'A_numerical_integrity',
          decision: 'accepted',
          reason: 'Finite tensor with expected shape.',
          measured: { length: analysis.length, nan: 0, inf: 0 },
          threshold: null,
        })
      );
    }

    // Gate B — Clipping risk (hard reject from 5.2C gap)
    if (analysis.valid && !(analysis.nan || analysis.posInf || analysis.negInf)) {
      if (analysis.clipPct > thr.maxClipPct) {
        gates.push(
          gateResult({
            gate: 'B_clipping_risk',
            decision: 'rejected',
            reason: 'Clipping percentage exceeds calibrated reject threshold.',
            measured: {
              clipPct: analysis.clipPct,
              below0: analysis.below0,
              above1: analysis.above1,
              min: analysis.min,
              max: analysis.max,
              maxAbs: analysis.maxAbs,
            },
            threshold: thr.maxClipPct,
            meta: {
              evidenceOkMaxClipPct: thr.evidenceOkMaxClipPct,
              evidenceBadMinClipPct: thr.evidenceBadMinClipPct,
              source: thr.source,
            },
          })
        );
      } else if (analysis.maxAbs > thr.maxAbsValue) {
        gates.push(
          gateResult({
            gate: 'B_clipping_risk',
            decision: 'rejected',
            reason: 'Absolute extreme exceeds calibrated reject threshold.',
            measured: {
              clipPct: analysis.clipPct,
              min: analysis.min,
              max: analysis.max,
              maxAbs: analysis.maxAbs,
            },
            threshold: thr.maxAbsValue,
            meta: {
              evidenceOkMaxAbs: thr.evidenceOkMaxAbs,
              evidenceBadMinAbs: thr.evidenceBadMinAbs,
              source: thr.source,
            },
          })
        );
      } else if (analysis.clipPct > thr.warnClipPct || analysis.maxAbs > thr.warnMaxAbs) {
        gates.push(
          gateResult({
            gate: 'B_clipping_risk',
            decision: 'warning',
            reason: 'Elevated clipping or extremes; still below reject thresholds.',
            measured: {
              clipPct: analysis.clipPct,
              maxAbs: analysis.maxAbs,
              min: analysis.min,
              max: analysis.max,
            },
            threshold: { warnClipPct: thr.warnClipPct, warnMaxAbs: thr.warnMaxAbs },
          })
        );
      } else {
        gates.push(
          gateResult({
            gate: 'B_clipping_risk',
            decision: 'accepted',
            reason: 'Clipping and extremes within calibrated bounds.',
            measured: {
              clipPct: analysis.clipPct,
              maxAbs: analysis.maxAbs,
              min: analysis.min,
              max: analysis.max,
            },
            threshold: { maxClipPct: thr.maxClipPct, maxAbsValue: thr.maxAbsValue },
          })
        );
      }
    } else {
      gates.push(
        gateResult({
          gate: 'B_clipping_risk',
          decision: 'rejected',
          reason: 'Skipped / failed because Gate A already failed.',
          measured: { clipPct: analysis.clipPct, maxAbs: analysis.maxAbs },
          threshold: thr.maxClipPct,
        })
      );
    }

    // Gate C — Output integrity (diagnostic only)
    gates.push(
      gateResult({
        gate: 'C_output_integrity',
        decision: 'diagnostic',
        reason:
          'Residual / distribution metrics are reported only; Stage 5.2C did not store enough residual statistics to set a reject threshold without inventing one.',
        measured: {
          outputMean: analysis.mean,
          outputStd: analysis.std,
          residual: residual,
          perChannel: analysis.channels.map(function (ch) {
            return { name: ch.name, mean: ch.mean, min: ch.min, max: ch.max, below0: ch.below0, above1: ch.above1 };
          }),
        },
        threshold: null,
        meta: { enforcing: false },
      })
    );

    // Gate D — aggregate decision
    const rejected = gates.some(function (g) {
      return g.decision === 'rejected';
    });
    const warning = gates.some(function (g) {
      return g.decision === 'warning';
    });
    let decision = 'accepted';
    let reason = 'All enforcing gates passed.';
    if (rejected) {
      decision = 'rejected';
      const first = gates.find(function (g) {
        return g.decision === 'rejected';
      });
      reason = first ? first.gate + ': ' + first.reason : 'Rejected by quality gates.';
    } else if (warning) {
      decision = 'warning';
      reason = 'Accepted with warnings.';
    }

    gates.push(
      gateResult({
        gate: 'D_result_acceptance',
        decision: decision,
        reason: reason,
        measured: { rejected: rejected, warning: warning },
        threshold: null,
        meta: {
          note: 'Passing gates does not guarantee visual deblurring quality.',
        },
      })
    );

    return {
      decision: decision,
      accepted: decision === 'accepted' || decision === 'warning',
      gates: gates,
      analysis: analysis,
      residual: residual,
      thresholds: {
        maxClipPct: thr.maxClipPct,
        maxAbsValue: thr.maxAbsValue,
        warnClipPct: thr.warnClipPct,
        warnMaxAbs: thr.warnMaxAbs,
        source: thr.source,
      },
    };
  }

  return {
    NAFNET_GATE_THRESHOLDS: NAFNET_GATE_THRESHOLDS,
    analyzeNafnetRawOutput: analyzeNafnetRawOutput,
    analyzeResidual: analyzeResidual,
    evaluateNafnetQualityGates: evaluateNafnetQualityGates,
  };
});
