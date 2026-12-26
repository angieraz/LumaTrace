/**
 * Shared Restormer DPDD Single WASM helpers (Node + browser research only).
 * Padding matches Restormer demo.py: reflect pad to multiple of 8, then crop.
 */
export const RESTORMER_MODEL = Object.freeze({
  id: 'restormer-dpdd-single',
  relativePath: 'vendor/models/restormer-dpdd-single/restormer-dpdd-single.onnx',
  sha256: '0edc3680ae2b4c8efe0c32ce1e7f60716301a29c20b98298e11e112066d5fb66',
  byteLength: 106257660,
  inputName: 'input',
  outputName: 'output',
  channels: 3,
  padderSize: 8,
});

export const ORT_ASSETS = Object.freeze({
  version: '1.31.1',
  'vendor/onnxruntime/ort.wasm.min.mjs':
    'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234',
  'vendor/onnxruntime/ort-wasm-simd-threaded.mjs':
    '30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3',
  'vendor/onnxruntime/ort-wasm-simd-threaded.wasm':
    '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
});

export function padAmount(size, padder = RESTORMER_MODEL.padderSize) {
  if (size % padder === 0) return 0;
  return ((Math.floor((size + padder) / padder)) * padder) - size;
}

/** Reflect-pad NCHW float32 (right/bottom), matching F.pad(..., 'reflect'). */
export function padNchwReflect(data, height, width, padder = RESTORMER_MODEL.padderSize) {
  const padH = padAmount(height, padder);
  const padW = padAmount(width, padder);
  if (!padH && !padW) {
    return { data, dims: [1, 3, height, width], padH: 0, padW: 0, origH: height, origW: width };
  }
  const outH = height + padH;
  const outW = width + padW;
  const out = new Float32Array(3 * outH * outW);
  for (let c = 0; c < 3; c += 1) {
    const src = data.subarray(c * height * width, (c + 1) * height * width);
    const dstBase = c * outH * outW;
    for (let y = 0; y < outH; y += 1) {
      const sy = reflectIndex(y, height);
      for (let x = 0; x < outW; x += 1) {
        const sx = reflectIndex(x, width);
        out[dstBase + y * outW + x] = src[sy * width + sx];
      }
    }
  }
  return { data: out, dims: [1, 3, outH, outW], padH, padW, origH: height, origW: width };
}

function reflectIndex(i, size) {
  if (size === 1) return 0;
  // PyTorch reflect: mirrors without repeating the edge pixel.
  while (i < 0 || i >= size) {
    if (i < 0) i = -i;
    else if (i >= size) i = 2 * size - 2 - i;
  }
  return i;
}

export function cropNchw(data, paddedH, paddedW, origH, origW) {
  if (paddedH === origH && paddedW === origW) return data;
  const out = new Float32Array(3 * origH * origW);
  for (let c = 0; c < 3; c += 1) {
    const srcBase = c * paddedH * paddedW;
    const dstBase = c * origH * origW;
    for (let y = 0; y < origH; y += 1) {
      out.set(
        data.subarray(srcBase + y * paddedW, srcBase + y * paddedW + origW),
        dstBase + y * origW
      );
    }
  }
  return out;
}

export function clamp01(data) {
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i];
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return out;
}

export function syntheticNchw(height, width, seed = 1) {
  const out = new Float32Array(3 * height * width);
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s & 0xffff) / 0xffff;
  };
  for (let i = 0; i < height * width; i += 1) {
    out[i] = rnd() * 0.7 + 0.1;
    out[height * width + i] = rnd() * 0.5 + 0.2;
    out[2 * height * width + i] = rnd() * 0.3 + 0.3;
  }
  return out;
}

export function rgbaToNchwFloat01(rgba, height, width) {
  const out = new Float32Array(3 * height * width);
  for (let i = 0; i < height * width; i += 1) {
    const o = i * 4;
    out[i] = rgba[o] / 255;
    out[height * width + i] = rgba[o + 1] / 255;
    out[2 * height * width + i] = rgba[o + 2] / 255;
  }
  return out;
}

export function nchwToRgba(nchw, height, width, alpha = null) {
  const out = new Uint8ClampedArray(height * width * 4);
  for (let i = 0; i < height * width; i += 1) {
    const o = i * 4;
    out[o] = Math.round(Math.min(1, Math.max(0, nchw[i])) * 255);
    out[o + 1] = Math.round(Math.min(1, Math.max(0, nchw[height * width + i])) * 255);
    out[o + 2] = Math.round(Math.min(1, Math.max(0, nchw[2 * height * width + i])) * 255);
    out[o + 3] = alpha ? alpha[i] : 255;
  }
  return out;
}

export function prepareInferenceInput(nchw, height, width) {
  return padNchwReflect(nchw, height, width, RESTORMER_MODEL.padderSize);
}

export function postprocessOutput(paddedOut, padInfo) {
  const cropped = cropNchw(
    paddedOut,
    padInfo.dims[2],
    padInfo.dims[3],
    padInfo.origH,
    padInfo.origW
  );
  return clamp01(cropped);
}

export function tensorStats(data) {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let nan = 0;
  let inf = 0;
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i];
    if (Number.isNaN(v)) nan += 1;
    else if (!Number.isFinite(v)) inf += 1;
    else {
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
  }
  return {
    min: min === Infinity ? null : min,
    max: max === -Infinity ? null : max,
    mean: data.length ? sum / data.length : null,
    nan,
    inf,
  };
}

export function round(n, d = 4) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
