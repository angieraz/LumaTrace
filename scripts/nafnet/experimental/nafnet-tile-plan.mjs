/**
 * Stage 5.2E — experimental NAFNet tile planner (research only).
 * Same convention as SR tiling: non-overlapping cores; overlap = halo per side.
 * Same-resolution output (scale = 1). Not wired into production adapter/Worker.
 */

export function padAmount(size, padder = 16) {
  return (padder - (size % padder)) % padder;
}

/**
 * @returns {{tileSize, overlap, cols, rows, tiles, inferencePixels, maxTileWidth, maxTileHeight, maxTilePixels}}
 */
export function planNafnetTiles(width, height, tileSize, overlap) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('Image width and height must be positive integers.');
  }
  if (!Number.isInteger(tileSize) || tileSize < 16) {
    throw new Error('tileSize must be an integer >= 16.');
  }
  if (!Number.isInteger(overlap) || overlap < 0) {
    throw new Error('overlap must be a non-negative integer.');
  }
  if (overlap * 2 >= tileSize && !(width <= tileSize && height <= tileSize)) {
    throw new Error('overlap*2 must be < tileSize for multi-tile plans.');
  }

  const cols = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);
  const tiles = [];
  let inferencePixels = 0;
  let maxTileWidth = 0;
  let maxTileHeight = 0;
  let maxTilePixels = 0;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const cx = c * tileSize;
      const cy = r * tileSize;
      const cw = Math.min(tileSize, width - cx);
      const ch = Math.min(tileSize, height - cy);
      const ix = Math.max(0, cx - overlap);
      const iy = Math.max(0, cy - overlap);
      const iw = Math.min(width, cx + cw + overlap) - ix;
      const ih = Math.min(height, cy + ch + overlap) - iy;
      tiles.push({
        index: tiles.length,
        row: r,
        col: c,
        core: { x: cx, y: cy, w: cw, h: ch },
        input: { x: ix, y: iy, w: iw, h: ih },
        // Where core sits inside the inference patch
        crop: { x: cx - ix, y: cy - iy, w: cw, h: ch },
      });
      inferencePixels += iw * ih;
      maxTileWidth = Math.max(maxTileWidth, iw);
      maxTileHeight = Math.max(maxTileHeight, ih);
      maxTilePixels = Math.max(maxTilePixels, iw * ih);
    }
  }

  return {
    tileSize,
    overlap,
    cols,
    rows,
    tiles,
    inferencePixels,
    maxTileWidth,
    maxTileHeight,
    maxTilePixels,
  };
}

/** Each output pixel must be written exactly once by cores. */
export function computeNafnetTileCoverage(plan, width, height) {
  const counts = new Uint8Array(width * height);
  for (const t of plan.tiles) {
    for (let y = 0; y < t.core.h; y += 1) {
      let p = (t.core.y + y) * width + t.core.x;
      for (let x = 0; x < t.core.w; x += 1, p += 1) {
        counts[p] = Math.min(255, counts[p] + 1);
      }
    }
  }
  let missing = 0;
  let duplicated = 0;
  for (let i = 0; i < counts.length; i += 1) {
    if (counts[i] === 0) missing += 1;
    else if (counts[i] > 1) duplicated += 1;
  }
  return { outputPixels: width * height, missing, duplicated, counts };
}

/** Vertical/horizontal seam bands one pixel wide along internal core boundaries. */
export function seamPixelIndices(plan, width, height) {
  const set = new Set();
  for (const t of plan.tiles) {
    // Right edge of core (if not image edge)
    if (t.core.x + t.core.w < width) {
      const x = t.core.x + t.core.w - 1;
      for (let y = t.core.y; y < t.core.y + t.core.h; y += 1) {
        set.add(y * width + x);
        set.add(y * width + x + 1);
      }
    }
    // Bottom edge
    if (t.core.y + t.core.h < height) {
      const y = t.core.y + t.core.h - 1;
      for (let x = t.core.x; x < t.core.x + t.core.w; x += 1) {
        set.add(y * width + x);
        set.add((y + 1) * width + x);
      }
    }
  }
  return [...set];
}
