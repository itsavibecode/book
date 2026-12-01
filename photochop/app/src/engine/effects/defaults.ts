// Built-in gradient presets and seamless procedural patterns. Everything is generated in code and
// deterministic (no randomness beyond the stable hash), so the presets are the same on every
// machine and in every test run.
import type { GradientDef, GradientStop, RGBA } from '../types';
import { makeImageData } from '../util';
import { hash01 } from './glsl';

const T: RGBA = [0, 0, 0, 0];
const TW: RGBA = [255, 255, 255, 0];

function hex(h: string, a = 255): RGBA {
  const v = parseInt(h.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255, a];
}

function g(stops: Array<[number, RGBA]>, type: GradientDef['type'] = 'linear', angle = 0): GradientDef {
  return { type, angle, scale: 1, reverse: false, dither: false, stops: stops.map(([pos, color]): GradientStop => ({ pos, color })) };
}

/** Named presets for the gradient picker (fresh objects on every call). */
export function defaultGradients(): Array<{ name: string; gradient: GradientDef }> {
  return [
    { name: 'Black to white', gradient: g([[0, hex('#000000')], [1, hex('#ffffff')]]) },
    { name: 'Black to transparent', gradient: g([[0, hex('#000000')], [1, T]]) },
    { name: 'White to transparent', gradient: g([[0, hex('#ffffff')], [1, TW]]) },
    { name: 'Violet to orange', gradient: g([[0, hex('#29148c')], [1, hex('#ff8c00')]]) },
    { name: 'Blue, red, yellow', gradient: g([[0, hex('#0a00b2')], [0.5, hex('#ff0000')], [1, hex('#fffc00')]]) },
    { name: 'Navy to cream', gradient: g([[0, hex('#1b2a49')], [1, hex('#f4ead5')]]) },
    { name: 'Sunset', gradient: g([[0, hex('#2b1055')], [0.35, hex('#b4246a')], [0.7, hex('#f2763a')], [1, hex('#ffd36e')]], 'linear', 90) },
    { name: 'Ocean', gradient: g([[0, hex('#03256c')], [0.55, hex('#1768ac')], [1, hex('#06bee1')]], 'linear', 90) },
    { name: 'Forest', gradient: g([[0, hex('#0b3d20')], [0.6, hex('#2e7d32')], [1, hex('#a5d66f')]], 'linear', 90) },
    { name: 'Steel', gradient: g([[0, hex('#4b5560')], [0.3, hex('#c9d1d9')], [0.5, hex('#7d8790')], [0.75, hex('#e8edf1')], [1, hex('#5b6670')]]) },
    { name: 'Chrome', gradient: g([[0, hex('#29abe2')], [0.48, hex('#ffffff')], [0.5, hex('#8c6239')], [0.6, hex('#d9b38c')], [1, hex('#ffffff')]], 'linear', 90) },
    { name: 'Gold', gradient: g([[0, hex('#7a5410')], [0.3, hex('#f7d774')], [0.55, hex('#b8862b')], [0.8, hex('#fcefb4')], [1, hex('#8c6418')]]) },
    { name: 'Copper', gradient: g([[0, hex('#5c2a12')], [0.4, hex('#d98b5f')], [0.7, hex('#a0522d')], [1, hex('#f0b48c')]]) },
    { name: 'Rainbow', gradient: g([[0, hex('#ff0000')], [0.17, hex('#ff8000')], [0.33, hex('#ffff00')], [0.5, hex('#00c000')], [0.67, hex('#00a0ff')], [0.83, hex('#4000ff')], [1, hex('#c000ff')]]) },
    { name: 'Pastel', gradient: g([[0, hex('#ffd1dc')], [0.5, hex('#e0d4ff')], [1, hex('#c7f0e8')]]) },
    { name: 'Transparent stripes', gradient: g([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((i): Array<[number, RGBA]> => {
      const c = i % 2 === 0 ? hex('#000000') : T;
      return [[i / 10, c], [(i + 1) / 10 - 0.0001, c]];
    })) },
    { name: 'Spotlight', gradient: g([[0, hex('#ffffff')], [1, TW]], 'radial') },
    { name: 'Vignette', gradient: g([[0, T], [0.55, T], [1, hex('#000000')]], 'radial') },
  ];
}

// ----- patterns -----

type Painter = (x: number, y: number) => RGBA;

function paint(w: number, h: number, f: Painter): ImageData {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = f(x, y), i = (y * w + x) * 4;
    d[i] = v[0]; d[i + 1] = v[1]; d[i + 2] = v[2]; d[i + 3] = v[3];
  }
  return makeImageData(w, h, d);
}

const INK: RGBA = [24, 24, 24, 255];

/** Coverage (0..1) of a pixel whose centre is `dist` px from an edge, `half` px on each side of a line. */
function cover(dist: number, half: number): number {
  return Math.min(1, Math.max(0, half + 0.5 - dist));
}

function ink(a: number, c: RGBA = INK): RGBA {
  return [c[0], c[1], c[2], Math.round(c[3] * a)];
}

/** Periodic value noise in 0..1 (period = cells, seamless across the tile). */
function valueNoise(x: number, y: number, size: number, cells: number, seed: number): number {
  const fx = (x / size) * cells, fy = (y / size) * cells;
  const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const v = (i: number, j: number) => hash01(((i % cells) + cells) % cells, ((j % cells) + cells) % cells, seed);
  const top = v(ix, iy) + (v(ix + 1, iy) - v(ix, iy)) * sx;
  const bot = v(ix, iy + 1) + (v(ix + 1, iy + 1) - v(ix, iy + 1)) * sx;
  return top + (bot - top) * sy;
}

function grey(v: number): RGBA {
  const c = Math.round(Math.min(255, Math.max(0, v)));
  return [c, c, c, 255];
}

/** Built-in seamless patterns (fresh ImageData on every call). */
export function builtinPatterns(): Array<{ name: string; image: ImageData }> {
  return [
    { name: 'Dots', image: paint(16, 16, (x, y) => ink(cover(Math.hypot(x + 0.5 - 8, y + 0.5 - 8), 3))) },
    { name: 'Stripes', image: paint(8, 8, (_x, y) => ink(y < 3 ? 1 : 0)) },
    { name: 'Diagonal stripes', image: paint(16, 16, (x, y) => {
      // Distance from the pixel centre to the nearest line x + y = 16k, measured across the line.
      const s = (x + y + 1) % 16, d = Math.min(s, 16 - s) / Math.SQRT2;
      return ink(cover(d, 2));
    }) },
    { name: 'Checks', image: paint(16, 16, (x, y) => grey(((x >> 3) + (y >> 3)) % 2 === 0 ? 205 : 150)) },
    { name: 'Grid', image: paint(16, 16, (x, y) => ink(x === 0 || y === 0 ? 1 : 0)) },
    { name: 'Cross-hatch', image: paint(16, 16, (x, y) => {
      const s1 = (x + y + 1) % 16, s2 = (((x - y) % 16) + 16) % 16;
      const d1 = Math.min(s1, 16 - s1) / Math.SQRT2, d2 = Math.min(s2, 16 - s2) / Math.SQRT2;
      return ink(Math.max(cover(d1, 0.6), cover(d2, 0.6)));
    }) },
    { name: 'Noise grain', image: paint(64, 64, (x, y) => grey(128 + (hash01(x, y, 11) + hash01(x, y, 12) - 1) * 70)) },
    { name: 'Paper', image: paint(64, 64, (x, y) => {
      const v = 0.6 * valueNoise(x, y, 64, 8, 21) + 0.3 * valueNoise(x, y, 64, 16, 22) + 0.1 * hash01(x, y, 23);
      return [Math.round(236 + v * 14), Math.round(232 + v * 14), Math.round(222 + v * 14), 255];
    }) },
    { name: 'Canvas weave', image: paint(16, 16, (x, y) => {
      const warp = 0.5 + 0.5 * Math.cos(((x + 0.5) / 4) * Math.PI);
      const weft = 0.5 + 0.5 * Math.cos(((y + 0.5) / 4) * Math.PI);
      const over = ((x >> 2) + (y >> 2)) % 2 === 0 ? warp : weft;
      const v = 168 + over * 60 + (hash01(x, y, 31) - 0.5) * 12;
      return [Math.round(v), Math.round(v * 0.95), Math.round(v * 0.85), 255];
    }) },
    { name: 'Bricks', image: paint(32, 32, (x, y) => {
      const row = y >> 3, off = row % 2 === 0 ? 0 : 8;
      const mortar = y % 8 === 7 || (x + off) % 16 === 15;
      if (mortar) return grey(200);
      const n = (hash01(((x + off) >> 4) % 2, row, 41) - 0.5) * 30 + (hash01(x, y, 42) - 0.5) * 14;
      return [Math.round(160 + n), Math.round(72 + n * 0.5), Math.round(52 + n * 0.4), 255];
    }) },
  ];
}
