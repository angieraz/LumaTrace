/**
 * Shared NAFNet WASM verification helpers (Node + browser).
 * Padding matches official NAFNet check_image_size: F.pad constant 0 on right/bottom.
 */
export const NAFNET_MODEL = Object.freeze({
  id: 'nafnet-gopro-w32',
  relativePath: 'vendor/models/nafnet-gopro-w32/nafnet-gopro-w32.onnx',
  sha256: '4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936',
  byteLength: 68893222,
  inputName: 'input',
  outputName: 'output',
  channels: 3,
  padderSize: 16,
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

/** Pad amount so size becomes a multiple of padder (0 if already aligned). */
export function padAmount(size, padder = NAFNET_MODEL.padderSize) {
  return (padder - (size % padder)) % padder;
}

/**
 * Official NAFNet F.pad(x, (0, padW, 0, padH)) — zero fill on right and bottom.
 * @returns {{ data: Float32Array, dims: [1,3,H,W], padH: number, padW: number, origH: number, origW: number }}
 */
export function padNchwZero(data, height, width, padder = NAFNET_MODEL.padderSize) {
  const padH = padAmount(height, padder);
  const padW = padAmount(width, padder);
  if (!padH && !padW) {
    return {
      data,
      dims: [1, 3, height, width],
      padH: 0,
      padW: 0,
      origH: height,
      origW: width,
    };
  }
  const outH = height + padH;
  const outW = width + padW;
  const planeIn = height * width;
  const planeOut = outH * outW;
  const out = new Float32Array(3 * planeOut);
  for (let c = 0; c < 3; c += 1) {
    const srcBase = c * planeIn;
    const dstBase = c * planeOut;
    for (let y = 0; y < height; y += 1) {
      out.set(data.subarray(srcBase + y * width, srcBase + y * width + width), dstBase + y * outW);
    }
  }
  return {
    data: out,
    dims: [1, 3, outH, outW],
    padH,
    padW,
    origH: height,
    origW: width,
  };
}

/** Crop NCHW tensor back to original H×W (drop right/bottom pad). */
export function cropNchw(data, paddedH, paddedW, origH, origW) {
  if (paddedH === origH && paddedW === origW) return data;
  const planeIn = paddedH * paddedW;
  const planeOut = origH * origW;
  const out = new Float32Array(3 * planeOut);
  for (let c = 0; c < 3; c += 1) {
    const srcBase = c * planeIn;
    const dstBase = c * planeOut;
    for (let y = 0; y < origH; y += 1) {
      out.set(
        data.subarray(srcBase + y * paddedW, srcBase + y * paddedW + origW),
        dstBase + y * origW
      );
    }
  }
  return out;
}

/** RGBA uint8 → RGB NCHW float32 [0,1] (drop alpha). */
export function rgbaToNchwFloat01(rgba, height, width) {
  if (!(rgba instanceof Uint8ClampedArray) && !(rgba instanceof Uint8Array)) {
    throw new TypeError('Expected Uint8/Uint8ClampedArray RGBA');
  }
  if (rgba.length !== height * width * 4) {
    throw new RangeError('RGBA length mismatch');
  }
  const plane = height * width;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    const p = i * 4;
    out[i] = rgba[p] / 255;
    out[plane + i] = rgba[p + 1] / 255;
    out[2 * plane + i] = rgba[p + 2] / 255;
  }
  return out;
}

/** Deterministic synthetic NCHW RGB float32 [0,1] (checker + gradients). */
export function syntheticNchw(height, width) {
  const plane = height * width;
  const data = new Float32Array(3 * plane);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const checker = ((x >> 2) + (y >> 2)) & 1;
      data[i] = x / Math.max(1, width - 1);
      data[plane + i] = y / Math.max(1, height - 1);
      data[2 * plane + i] = checker ? 0.85 : 0.15;
    }
  }
  return data;
}

/** Deterministic RGBA uint8 matching syntheticNchw for preprocess path. */
export function syntheticRgba(height, width) {
  const data = new Uint8ClampedArray(height * width * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const checker = ((x >> 2) + (y >> 2)) & 1;
      data[p] = Math.round((255 * x) / Math.max(1, width - 1));
      data[p + 1] = Math.round((255 * y) / Math.max(1, height - 1));
      data[p + 2] = checker ? 217 : 38; // ~0.85 / ~0.15
      data[p + 3] = 255;
    }
  }
  return data;
}

export function tensorStats(data) {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let nonFinite = 0;
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i];
    if (!Number.isFinite(v)) {
      nonFinite += 1;
      continue;
    }
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const n = data.length - nonFinite;
  return {
    min: n ? min : null,
    max: n ? max : null,
    mean: n ? sum / n : null,
    nonFinite,
  };
}

export function maxAbsDiff(a, b) {
  if (a.length !== b.length) return Infinity;
  let m = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i] - b[i]);
    if (d > m) m = d;
  }
  return m;
}

export function round(n, d = 4) {
  if (!Number.isFinite(n)) return n;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

/**
 * Full preprocess → expects caller to run session → postprocess crop.
 * Returns padded tensor ready for ORT.
 */
export function prepareInferenceInput(nchwRgb01, height, width) {
  const padded = padNchwZero(nchwRgb01, height, width);
  return padded;
}

export function postprocessOutput(paddedOut, padInfo) {
  const [, , ph, pw] = padInfo.dims;
  return cropNchw(paddedOut, ph, pw, padInfo.origH, padInfo.origW);
}
