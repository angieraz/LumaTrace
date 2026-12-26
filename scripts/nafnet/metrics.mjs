/**
 * Pure-JS image metrics for NAFNet quality benchmark (no new dependencies).
 * Inputs are HWC or flat RGB float32 in [0,1] (or unclamped for analysis).
 */

function asHWC(data, height, width, channels = 3) {
  if (data.length !== height * width * channels) {
    throw new RangeError(`data length ${data.length} != ${height * width * channels}`);
  }
  return { data, height, width, channels };
}

export function psnrRGB(a, b, height, width) {
  const n = height * width * 3;
  let mse = 0;
  for (let i = 0; i < n; i += 1) {
    const d = a[i] - b[i];
    mse += d * d;
  }
  mse /= n;
  if (mse <= 1e-12) return 99;
  return 10 * Math.log10(1 / mse);
}

/** Gaussian kernel 1D */
function gauss1d(size, sigma) {
  const half = (size - 1) / 2;
  const k = new Float64Array(size);
  let sum = 0;
  for (let i = 0; i < size; i += 1) {
    const x = i - half;
    k[i] = Math.exp(-(x * x) / (2 * sigma * sigma));
    sum += k[i];
  }
  for (let i = 0; i < size; i += 1) k[i] /= sum;
  return k;
}

function convSeparableGray(src, h, w, k) {
  const tmp = new Float64Array(h * w);
  const out = new Float64Array(h * w);
  const r = (k.length - 1) >> 1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let acc = 0;
      for (let i = -r; i <= r; i += 1) {
        const xx = Math.min(w - 1, Math.max(0, x + i));
        acc += src[y * w + xx] * k[i + r];
      }
      tmp[y * w + x] = acc;
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let acc = 0;
      for (let i = -r; i <= r; i += 1) {
        const yy = Math.min(h - 1, Math.max(0, y + i));
        acc += tmp[yy * w + x] * k[i + r];
      }
      out[y * w + x] = acc;
    }
  }
  return out;
}

function toLuma(rgb, h, w) {
  const y = new Float64Array(h * w);
  for (let i = 0; i < h * w; i += 1) {
    const r = rgb[i * 3];
    const g = rgb[i * 3 + 1];
    const b = rgb[i * 3 + 2];
    y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  return y;
}

/**
 * Mean SSIM on luma (Wang et al.), 11×11 Gaussian, σ=1.5, L=1.
 */
export function ssimRGB(a, b, height, width) {
  const ya = toLuma(a, height, width);
  const yb = toLuma(b, height, width);
  const k = gauss1d(11, 1.5);
  const mu1 = convSeparableGray(ya, height, width, k);
  const mu2 = convSeparableGray(yb, height, width, k);
  const n = height * width;
  const a2 = new Float64Array(n);
  const b2 = new Float64Array(n);
  const ab = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    a2[i] = ya[i] * ya[i];
    b2[i] = yb[i] * yb[i];
    ab[i] = ya[i] * yb[i];
  }
  const mu1mu1 = new Float64Array(n);
  const mu2mu2 = new Float64Array(n);
  const mu1mu2 = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    mu1mu1[i] = mu1[i] * mu1[i];
    mu2mu2[i] = mu2[i] * mu2[i];
    mu1mu2[i] = mu1[i] * mu2[i];
  }
  const s1 = convSeparableGray(a2, height, width, k);
  const s2 = convSeparableGray(b2, height, width, k);
  const s12 = convSeparableGray(ab, height, width, k);
  const C1 = 0.01 * 0.01;
  const C2 = 0.03 * 0.03;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const sigma1 = s1[i] - mu1mu1[i];
    const sigma2 = s2[i] - mu2mu2[i];
    const sigma12 = s12[i] - mu1mu2[i];
    const num = (2 * mu1mu2[i] + C1) * (2 * sigma12 + C2);
    const den = (mu1mu1[i] + mu2mu2[i] + C1) * (sigma1 + sigma2 + C2);
    sum += num / den;
  }
  return sum / n;
}

export function analyzeRawOutput(nchw, height, width) {
  const plane = height * width;
  let nan = 0;
  let posInf = 0;
  let negInf = 0;
  let below0 = 0;
  let above1 = 0;
  let min = Infinity;
  let max = -Infinity;
  const channel = [
    { below0: 0, above1: 0, min: Infinity, max: -Infinity },
    { below0: 0, above1: 0, min: Infinity, max: -Infinity },
    { below0: 0, above1: 0, min: Infinity, max: -Infinity },
  ];
  for (let c = 0; c < 3; c += 1) {
    for (let i = 0; i < plane; i += 1) {
      const v = nchw[c * plane + i];
      if (Number.isNaN(v)) {
        nan += 1;
        continue;
      }
      if (v === Infinity) {
        posInf += 1;
        continue;
      }
      if (v === -Infinity) {
        negInf += 1;
        continue;
      }
      if (v < min) min = v;
      if (v > max) max = v;
      if (v < 0) {
        below0 += 1;
        channel[c].below0 += 1;
      }
      if (v > 1) {
        above1 += 1;
        channel[c].above1 += 1;
      }
      if (v < channel[c].min) channel[c].min = v;
      if (v > channel[c].max) channel[c].max = v;
    }
  }
  const total = 3 * plane;
  return {
    nan,
    posInf,
    negInf,
    below0,
    above1,
    clipPct: ((below0 + above1) / total) * 100,
    min,
    max,
    channels: channel.map((ch, i) => ({
      name: ['R', 'G', 'B'][i],
      below0: ch.below0,
      above1: ch.above1,
      min: ch.min,
      max: ch.max,
    })),
  };
}

export function nchwToHwc(nchw, height, width) {
  const plane = height * width;
  const out = new Float32Array(plane * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const o = i * 3;
      out[o] = nchw[i];
      out[o + 1] = nchw[plane + i];
      out[o + 2] = nchw[2 * plane + i];
    }
  }
  return out;
}

export function hwcToNchw(hwc, height, width) {
  const plane = height * width;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    out[i] = hwc[i * 3];
    out[plane + i] = hwc[i * 3 + 1];
    out[2 * plane + i] = hwc[i * 3 + 2];
  }
  return out;
}

export function clamp01(hwc) {
  const out = new Float32Array(hwc.length);
  for (let i = 0; i < hwc.length; i += 1) {
    const v = hwc[i];
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return out;
}

export function hwcToUint8(hwc) {
  const out = new Uint8Array(hwc.length);
  for (let i = 0; i < hwc.length; i += 1) {
    const v = hwc[i] < 0 ? 0 : hwc[i] > 1 ? 1 : hwc[i];
    out[i] = Math.round(v * 255);
  }
  return out;
}

export { asHWC };
