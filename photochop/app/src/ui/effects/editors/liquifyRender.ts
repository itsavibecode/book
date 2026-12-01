// Liquify workspace drawing: a reduced copy of the layer warped through the field (the same maths
// as the liquify filter: output q shows the layer at q + offset(q), bilinear between field nodes
// and between pixels, premultiplied so transparent pixels add no colour), plus the mesh overlay.

export interface FieldData { w: number; h: number; data: Float32Array }

export interface Preview {
  /** Preview size in pixels and the document size it stands for. */
  pw: number; ph: number; W: number; H: number;
  /** The layer at preview size, premultiplied RGBA. */
  src: Float32Array;
  out: ImageData;
}

/** Most preview pixels warped per frame; keeps a stroke responsive on large documents. */
export const PREVIEW_PIXELS = 1_400_000;

/** Scales the layer (document-size, straight RGBA) down to at most `fitW` x `fitH` and PREVIEW_PIXELS. */
export function makePreview(layer: ImageData, fitW: number, fitH: number): Preview {
  const W = layer.width, H = layer.height;
  const k = Math.min(1, fitW / W, fitH / H, Math.sqrt(PREVIEW_PIXELS / (W * H)));
  const pw = Math.max(1, Math.round(W * k)), ph = Math.max(1, Math.round(H * k));
  const full = document.createElement('canvas');
  full.width = W; full.height = H;
  full.getContext('2d')!.putImageData(layer, 0, 0);
  const small = document.createElement('canvas');
  small.width = pw; small.height = ph;
  const g = small.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(full, 0, 0, pw, ph);
  const d = g.getImageData(0, 0, pw, ph).data;
  const src = new Float32Array(pw * ph * 4);
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    src[i] = d[i] * a; src[i + 1] = d[i + 1] * a; src[i + 2] = d[i + 2] * a; src[i + 3] = d[i + 3];
  }
  return { pw, ph, W, H, src, out: new ImageData(pw, ph) };
}

const off = new Float64Array(2);

/** Bilinear field offset (document px) at document point (x, y); 0 outside the grid. */
export function fieldAt(f: FieldData, W: number, H: number, x: number, y: number, out: Float64Array = off): Float64Array {
  const fw = f.w, fh = f.h, d = f.data;
  const gx = (x * (fw - 1)) / W, gy = (y * (fh - 1)) / H;
  const i = Math.floor(gx), j = Math.floor(gy), tx = gx - i, ty = gy - j;
  const in0 = i >= 0 && i < fw, in1 = i + 1 >= 0 && i + 1 < fw, jn0 = j >= 0 && j < fh, jn1 = j + 1 >= 0 && j + 1 < fh;
  const k00 = (j * fw + i) * 2, k01 = ((j + 1) * fw + i) * 2;
  for (let c = 0; c < 2; c++) {
    const a = in0 && jn0 ? d[k00 + c] : 0, b = in1 && jn0 ? d[k00 + 2 + c] : 0;
    const e = in0 && jn1 ? d[k01 + c] : 0, g = in1 && jn1 ? d[k01 + 2 + c] : 0;
    const top = a + (b - a) * tx, bot = e + (g - e) * tx;
    out[c] = top + (bot - top) * ty;
  }
  return out;
}

/** Warps the preview through the field into p.out. */
export function warpPreview(p: Preview, f: FieldData): ImageData {
  const { pw, ph, W, H, src } = p, od = p.out.data;
  const sx = pw / W, sy = ph / H;
  for (let y = 0; y < ph; y++) {
    const qy = (y + 0.5) / sy;
    for (let x = 0; x < pw; x++) {
      const qx = (x + 0.5) / sx;
      fieldAt(f, W, H, qx, qy);
      const fx = (qx + off[0]) * sx - 0.5, fy = (qy + off[1]) * sy - 0.5;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < 4; k++) {
        const xx = x0 + (k & 1), yy = y0 + (k >> 1);
        if (xx < 0 || yy < 0 || xx >= pw || yy >= ph) continue;
        const w = ((k & 1) ? tx : 1 - tx) * ((k >> 1) ? ty : 1 - ty), s = (yy * pw + xx) * 4;
        r += src[s] * w; g += src[s + 1] * w; b += src[s + 2] * w; a += src[s + 3] * w;
      }
      const o = (y * pw + x) * 4, inv = a > 0 ? 255 / a : 0;
      od[o] = r * inv; od[o + 1] = g * inv; od[o + 2] = b * inv; od[o + 3] = a;
    }
  }
  return p.out;
}

/**
 * The mesh: a grid laid on the layer, drawn where the field carries it (each grid point P is shown
 * at P - offset(P), a first-order inverse of the warp). `scale` maps document px to CSS px.
 */
export function drawMesh(g: CanvasRenderingContext2D, f: FieldData, W: number, H: number, scale: number): void {
  const step = Math.max(W, H) / 24, fine = step / 4;
  const line = (pts: Array<[number, number]>) => {
    g.beginPath();
    pts.forEach(([x, y], i) => {
      fieldAt(f, W, H, x, y);
      const X = (x - off[0]) * scale, Y = (y - off[1]) * scale;
      if (i) g.lineTo(X, Y); else g.moveTo(X, Y);
    });
    g.stroke();
  };
  const rows: Array<Array<[number, number]>> = [];
  for (let y = 0; y <= H + 0.01; y += step) { const r: Array<[number, number]> = []; for (let x = 0; x <= W + 0.01; x += fine) r.push([x, y]); rows.push(r); }
  for (let x = 0; x <= W + 0.01; x += step) { const c: Array<[number, number]> = []; for (let y = 0; y <= H + 0.01; y += fine) c.push([x, y]); rows.push(c); }
  // Two-tone line so the mesh reads on light and dark pictures alike.
  g.lineWidth = 2.5; g.strokeStyle = 'rgba(20, 26, 51, 0.55)';
  for (const r of rows) line(r);
  g.lineWidth = 1; g.strokeStyle = 'rgba(140, 180, 255, 0.85)';
  for (const r of rows) line(r);
}

/** Brush outline at a CSS point: a dark and a light ring. */
export function drawBrush(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.lineWidth = 3; g.strokeStyle = 'rgba(20, 26, 51, 0.8)';
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 1.25; g.strokeStyle = '#8cb4ff';
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
}

/** Largest offset in a field (0 when it does nothing). */
export function maxShift(f: FieldData): number {
  let m = 0;
  for (let i = 0; i < f.data.length; i++) m = Math.max(m, Math.abs(f.data[i]));
  return m;
}
