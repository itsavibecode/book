// Marching-ants outline of a mask at the 50 percent contour, plus two facts the UI shows: whether
// the mask is soft (has partly selected pixels) and the bounds of everything above zero. Pure
// function shared by the main thread (small masks) and antsWorker.ts (big ones).

export interface OutlineResult {
  /** Segments x0 y0 x1 y1 in document pixels, merged into horizontal and vertical runs. */
  seg: Float32Array;
  /** True when some pixel is between 1 and 254. */
  soft: boolean;
  /** How many pixels are between 1 and 254. */
  softCount: number;
  /** True when some pixel is above 127 (the ants have something to follow). */
  core: boolean;
  bounds: { x: number; y: number; w: number; h: number } | null;
}

export function computeOutline(w: number, h: number, data: Uint8Array): OutlineResult {
  const out: number[] = [];
  let soft = false, core = false, softCount = 0;
  let bx0 = w, by0 = h, bx1 = -1, by1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = data[row + x];
      if (!v) continue;
      if (v < 255) { soft = true; softCount++; }
      if (v > 127) core = true;
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      if (y > by1) by1 = y;
    }
  }
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[y * w + x] > 127;
  if (core) {
    for (let y = 0; y <= h; y++) {
      let start = -1;
      for (let x = 0; x <= w; x++) {
        const edge = x < w && inside(x, y - 1) !== inside(x, y);
        if (edge && start < 0) start = x;
        else if (!edge && start >= 0) { out.push(start, y, x, y); start = -1; }
      }
    }
    const open = new Int32Array(w + 1).fill(-1);
    for (let y = 0; y <= h; y++) {
      for (let x = 0; x <= w; x++) {
        const edge = y < h && inside(x - 1, y) !== inside(x, y);
        if (edge && open[x] < 0) open[x] = y;
        else if (!edge && open[x] >= 0) { out.push(x, open[x], x, y); open[x] = -1; }
      }
    }
  }
  return {
    seg: Float32Array.from(out), soft, softCount, core,
    bounds: bx1 < 0 ? null : { x: bx0, y: by0, w: bx1 - bx0 + 1, h: by1 - by0 + 1 },
  };
}
