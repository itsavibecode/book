// .cube LUT import (Adobe / Resolve format). OWNED BY THE ADJUST AGENT.
//
// Accepts TITLE, LUT_1D_SIZE, LUT_3D_SIZE, DOMAIN_MIN, DOMAIN_MAX, LUT_1D_INPUT_RANGE and
// LUT_3D_INPUT_RANGE (Resolve's single-range form), '#' comments, blank lines and any whitespace.
// Other upper-case keywords are ignored so newer files still load. Returns a 'lut' Asset: size^3
// RGB float triples, red fastest, output clamped to 0..1, sampled over inputs 0..1.
//  - 3D: sizes 2..65. A domain other than 0..1 is resampled onto the 0..1 grid (trilinear; inputs
//    outside the domain clamp to its edge).
//  - 1D: expanded to a 3D LUT of min(size, 65) points per axis, so Colour lookup has one code path.
//    Trilinear sampling of that cube reproduces the per-channel curve at 65-point resolution.
import { newId } from '../id';
import type { Asset } from '../types';
import { lut3 } from './img';

export const CUBE_3D_MIN = 2;
export const CUBE_3D_MAX = 65;
export const CUBE_1D_MAX = 65536;

interface Parsed {
  title: string;
  size1: number;
  size3: number;
  min: [number, number, number];
  max: [number, number, number];
  values: number[];
}

function fail(line: number, msg: string): never {
  throw new Error(line > 0 ? `This .cube file has a problem on line ${line}: ${msg}` : `This .cube file has a problem: ${msg}`);
}

function triple(parts: string[], line: number, what: string): [number, number, number] {
  if (parts.length !== 4) fail(line, `${what} needs three numbers.`);
  const v = parts.slice(1).map(Number);
  if (!v.every(Number.isFinite)) fail(line, `${what} has a value that is not a number.`);
  return [v[0], v[1], v[2]];
}

function sizeOf(parts: string[], line: number, what: string): number {
  if (parts.length !== 2 || !/^\d+$/.test(parts[1])) fail(line, `${what} needs one whole number.`);
  return Number(parts[1]);
}

function parse(text: string): Parsed {
  const p: Parsed = { title: '', size1: 0, size3: 0, min: [0, 0, 0], max: [1, 1, 1], values: [] };
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  for (let n = 0; n < lines.length; n++) {
    const ln = n + 1;
    const raw = lines[n];
    const hash = raw.indexOf('#');
    const line = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const key = parts[0];
    if (/^[-+.\d]/.test(key)) {
      if (parts.length !== 3) fail(ln, `expected three numbers (red, green, blue), found ${parts.length}.`);
      for (const s of parts) {
        const v = Number(s);
        if (!Number.isFinite(v)) fail(ln, `'${s}' is not a number.`);
        p.values.push(v);
      }
      continue;
    }
    if (p.values.length > 0) fail(ln, `'${key}' appears after the table data started.`);
    switch (key) {
      case 'TITLE': {
        const m = /^TITLE\s+"?(.*?)"?\s*$/.exec(line);
        p.title = m ? m[1] : '';
        break;
      }
      case 'LUT_1D_SIZE': p.size1 = sizeOf(parts, ln, 'LUT_1D_SIZE'); break;
      case 'LUT_3D_SIZE': p.size3 = sizeOf(parts, ln, 'LUT_3D_SIZE'); break;
      case 'DOMAIN_MIN': p.min = triple(parts, ln, 'DOMAIN_MIN'); break;
      case 'DOMAIN_MAX': p.max = triple(parts, ln, 'DOMAIN_MAX'); break;
      case 'LUT_1D_INPUT_RANGE':
      case 'LUT_3D_INPUT_RANGE': {
        if (parts.length !== 3) fail(ln, `${key} needs two numbers.`);
        const a = Number(parts[1]), b = Number(parts[2]);
        if (!Number.isFinite(a) || !Number.isFinite(b)) fail(ln, `${key} has a value that is not a number.`);
        p.min = [a, a, a]; p.max = [b, b, b];
        break;
      }
      default:
        if (!/^[A-Z][A-Z0-9_]*$/.test(key)) fail(ln, `'${key}' is not a keyword or a number.`);
    }
  }
  return p;
}

/** Linear sample of a 1D table (count entries) of channel c at t in 0..1. */
function sample1(values: number[], count: number, c: number, t: number): number {
  const x = Math.min(Math.max(t, 0), 1) * (count - 1);
  const i = Math.min(Math.floor(x), count - 2), f = x - i;
  const a = values[i * 3 + c], b = values[(i + 1) * 3 + c];
  return a + (b - a) * f;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Parses a .cube file into a 'lut' Asset. Throws an Error with a readable message on bad input. */
export function parseCubeLut(text: string, name: string): Asset {
  if (typeof text !== 'string' || !text.trim()) fail(0, 'the file is empty.');
  const p = parse(text);
  if (p.size1 && p.size3) fail(0, 'it declares both LUT_1D_SIZE and LUT_3D_SIZE.');
  if (!p.size1 && !p.size3) fail(0, 'it has no LUT_3D_SIZE or LUT_1D_SIZE line, so it is probably not a .cube LUT.');
  for (let c = 0; c < 3; c++) if (!(p.max[c] > p.min[c])) fail(0, 'DOMAIN_MAX must be larger than DOMAIN_MIN for every channel.');
  const label = name || p.title || 'LUT';
  const span = [0, 1, 2].map((c) => p.max[c] - p.min[c]);
  /** Position 0..1 within the domain of the grid value v (0..1 asset input). */
  const pos = (v: number, c: number) => (v - p.min[c]) / span[c];
  if (p.size3) {
    const n = p.size3;
    if (n < CUBE_3D_MIN || n > CUBE_3D_MAX) fail(0, `LUT_3D_SIZE is ${n}; sizes from ${CUBE_3D_MIN} to ${CUBE_3D_MAX} are supported.`);
    const want = n * n * n * 3;
    if (p.values.length !== want) fail(0, `LUT_3D_SIZE ${n} needs ${n * n * n} rows of data, found ${p.values.length / 3}.`);
    const src = new Float32Array(p.values);
    const unit = p.min.every((v) => v === 0) && p.max.every((v) => v === 1);
    const data = new Float32Array(want);
    if (unit) {
      for (let i = 0; i < want; i++) data[i] = clamp01(src[i]);
    } else {
      const m = n - 1, s = { size: n, data: src }, o = new Float64Array(3);
      for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
        lut3(s, pos(r / m, 0), pos(g / m, 1), pos(b / m, 2), o);
        const k = ((b * n + g) * n + r) * 3;
        data[k] = clamp01(o[0]); data[k + 1] = clamp01(o[1]); data[k + 2] = clamp01(o[2]);
      }
    }
    return { id: newId(), kind: 'lut', name: label, size: n, data };
  }
  const count = p.size1;
  if (count < 2 || count > CUBE_1D_MAX) fail(0, `LUT_1D_SIZE is ${count}; sizes from 2 to ${CUBE_1D_MAX} are supported.`);
  if (p.values.length !== count * 3) fail(0, `LUT_1D_SIZE ${count} needs ${count} rows of data, found ${p.values.length / 3}.`);
  const n = Math.min(count, CUBE_3D_MAX), m = n - 1;
  const curve = [0, 1, 2].map((c) => Float32Array.from({ length: n }, (_, i) => clamp01(sample1(p.values, count, c, pos(i / m, c)))));
  const data = new Float32Array(n * n * n * 3);
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const k = ((b * n + g) * n + r) * 3;
    data[k] = curve[0][r]; data[k + 1] = curve[1][g]; data[k + 2] = curve[2][b];
  }
  return { id: newId(), kind: 'lut', name: label, size: n, data };
}

/** An identity 3D LUT asset of the given size (tests, and a neutral starting point). */
export function identityLut(size: number, name = 'Identity'): Asset {
  const data = new Float32Array(size * size * size * 3), m = size - 1;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const k = ((b * size + g) * size + r) * 3;
    data[k] = r / m; data[k + 1] = g / m; data[k + 2] = b / m;
  }
  return { id: newId(), kind: 'lut', name, size, data };
}
