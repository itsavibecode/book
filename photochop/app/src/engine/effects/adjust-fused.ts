// Consecutive adjust effects run as ONE per-pixel pass on both paths, in floating point: unpack
// the pixel to straight floats once, run every effect in order (clamping to 0..1 after each and
// mixing by its amount), pack once. No 8-bit rounding between the effects.
import type { Effect } from '../types';
import type { GlRunner } from './gl-runner';
import { GLSL_HELPERS } from './glsl';
import { newImg } from './img';
import { accessorGlsl, bindInput, GLSL_HEADER, type GlImg, type GlInputs } from './passes';
import { LUT_SIZE, type AdjustCtx, type AdjustImpl, type Img, type PassInputs, type Uniforms } from './types';

export interface FusedItem {
  effect: Effect;
  impl: AdjustImpl;
  state: unknown;
  /** Compiled per-channel LUT when the effect uses impl.lut (3 * LUT_SIZE floats). */
  lut: Float32Array | null;
}

// ----- CPU -----

let rowBuf = new Float32Array(0);
let mixBuf = new Float32Array(0);

/**
 * LUT effect, clamp and amount mix in ONE loop over the row (the general path needs a copy for
 * the mix and a separate clamp loop). Same maths as the GLSL: lookup of the clamped value with
 * linear interpolation, clamp, then mix(previous, result, amount).
 */
function applyLut(px: Float32Array, n: number, lut: Float32Array, amt: number): void {
  const m = LUT_SIZE - 1, gB = LUT_SIZE, bB = 2 * LUT_SIZE;
  for (let i = 0, end = n * 4; i < end; i += 4) {
    px[i] = lookup(lut, 0, px[i], m, amt);
    px[i + 1] = lookup(lut, gB, px[i + 1], m, amt);
    px[i + 2] = lookup(lut, bB, px[i + 2], m, amt);
  }
}

/** One channel: clamped lookup with linear interpolation, clamp, mix(v, result, amt). Small enough to inline. */
function lookup(lut: Float32Array, base: number, v: number, m: number, amt: number): number {
  const x = (v < 0 ? 0 : v > 1 ? 1 : v) * m;
  let k = x | 0;
  if (k > m - 1) k = m - 1;
  const lo = lut[base + k];
  let r = lo + (lut[base + k + 1] - lo) * (x - k);
  r = r < 0 ? 0 : r > 1 ? 1 : r;
  return amt < 1 ? v * (1 - amt) + r * amt : r;
}

const INV255 = 1 / 255;

/**
 * src -> new Img (same placement). srcPremul / outPremul say how the bytes are stored. inputs[k]
 * holds item k's pre-pass and aux inputs (may be empty).
 */
export function runFusedCpu(src: Img, srcPremul: boolean, items: FusedItem[], inputs: PassInputs[], outPremul: boolean): Img {
  const out = newImg(src.x, src.y, src.w, src.h, src.scale);
  const w = src.w, n4 = w * 4;
  if (rowBuf.length < n4) { rowBuf = new Float32Array(n4); mixBuf = new Float32Array(n4); }
  const px = rowBuf, prev = mixBuf, s = src.data, d = out.data;
  const ctx: AdjustCtx = { x: src.x, y: 0, inputs: {} };
  for (let y = 0; y < src.h; y++) {
    const row = y * n4;
    for (let i = row, j = 0; j < n4; i += 4, j += 4) {
      const a8 = s[i + 3];
      if (srcPremul) {
        const inv = a8 > 0 ? 1 / a8 : 0;
        px[j] = Math.min(1, s[i] * inv); px[j + 1] = Math.min(1, s[i + 1] * inv); px[j + 2] = Math.min(1, s[i + 2] * inv);
      } else {
        px[j] = s[i] * INV255; px[j + 1] = s[i + 1] * INV255; px[j + 2] = s[i + 2] * INV255;
      }
      px[j + 3] = a8 * INV255;
    }
    ctx.y = src.y + y;
    for (let k = 0; k < items.length; k++) {
      const it = items[k], amt = it.effect.amount;
      if (it.lut) { applyLut(px, w, it.lut, amt); continue; }
      if (amt < 1) prev.set(px.subarray(0, n4));
      ctx.inputs = inputs[k] ?? {};
      it.impl.cpu?.(px, w, it.state, ctx);
      for (let j = 0; j < n4; j += 4) {
        for (let c = j; c < j + 3; c++) {
          let v = px[c];
          v = v < 0 ? 0 : v > 1 ? 1 : v;
          // GLSL mix(x, y, a) = x * (1 - a) + y * a, written the same way so both paths round alike.
          px[c] = amt < 1 ? prev[c] * (1 - amt) + v * amt : v;
        }
      }
    }
    for (let i = row, j = 0; j < n4; i += 4, j += 4) {
      const a8 = s[i + 3];
      if (a8 === 0) continue;
      const k = outPremul ? 255 * px[j + 3] : 255;
      d[i] = px[j] * k; d[i + 1] = px[j + 1] * k; d[i + 2] = px[j + 2] * k; d[i + 3] = a8;
    }
  }
  return out;
}

// ----- GL -----

/** `$name` -> `e<k>_name` so two instances of one effect can share a program. */
function rename(src: string, k: number): string {
  return src.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, `e${k}_$1`);
}

function lutGlsl(k: number): string {
  return `uniform highp sampler2D e${k}_lut;
float e${k}_ch(float v, int c) {
  float x = clamp(v, 0.0, 1.0) * ${(LUT_SIZE - 1).toFixed(1)};
  int i = min(int(floor(x)), ${LUT_SIZE - 2});
  float t = x - float(i);
  float a = texelFetch(e${k}_lut, ivec2(i, 0), 0)[c];
  float b = texelFetch(e${k}_lut, ivec2(i + 1, 0), 0)[c];
  return a + (b - a) * t;
}
vec3 e${k}_apply(vec3 c, float a, ivec2 p) { return vec3(e${k}_ch(c.r, 0), e${k}_ch(c.g, 1), e${k}_ch(c.b, 2)); }
`;
}

/** Fragment source of one fused pass; deterministic per (effect types, input kinds), so it caches. */
export function fusedSource(items: FusedItem[], inputs: GlInputs[]): string {
  const parts: string[] = [GLSL_HEADER, GLSL_HELPERS, 'uniform sampler2D u_src;\nuniform int u_inPremul;\nuniform int u_outPremul;\n'];
  parts.push(`uniform float u_amt[${Math.max(1, items.length)}];\n`);
  items.forEach((it, k) => {
    for (const [name, inp] of Object.entries(inputs[k] ?? {})) parts.push(accessorGlsl(`e${k}_${name}`, inp.kind));
    if (it.lut) parts.push(lutGlsl(k));
    else if (it.impl.glsl) parts.push(rename(it.impl.glsl, k));
    else throw new Error(`Adjust effect '${it.effect.type}' has neither glsl nor lut`);
  });
  parts.push(`void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 t = texelFetch(u_src, p, 0);
  float a = t.a;
  if (a <= 0.0) { o = vec4(0.0); return; }
  vec3 c = u_inPremul == 1 ? clamp(t.rgb / a, 0.0, 1.0) : t.rgb;
`);
  items.forEach((_it, k) => parts.push(`  c = mix(c, clamp(e${k}_apply(c, a, p), 0.0, 1.0), u_amt[${k}]);\n`));
  parts.push('  o = u_outPremul == 1 ? vec4(c * a, a) : vec4(c, a);\n}\n');
  return parts.join('');
}

function prefixed(u: Uniforms, k: number): Uniforms {
  const n = (s: string) => (s.startsWith('$') ? `e${k}_${s.slice(1)}` : s);
  return {
    f: (s, v) => u.f(n(s), v), i: (s, v) => u.i(n(s), v), ui: (s, v) => u.ui(n(s), v), v2: (s, a, b) => u.v2(n(s), a, b),
    v3: (s, a, b, c) => u.v3(n(s), a, b, c), v4: (s, a, b, c, d) => u.v4(n(s), a, b, c, d),
    fv: (s, v) => u.fv(n(s), v), v4v: (s, v) => u.v4v(n(s), v), mat3: (s, m) => u.mat3(n(s), m),
  };
}

/** LUT textures, cached per compiled LUT array (a new array means new params). */
const lutTextures = new WeakMap<Float32Array, { gl: WebGL2RenderingContext; tex: WebGLTexture }>();

function lutTexture(r: GlRunner, lut: Float32Array): WebGLTexture {
  const hit = lutTextures.get(lut);
  if (hit && hit.gl === r.gl) return hit.tex;
  const data = new Float32Array(LUT_SIZE * 4);
  for (let i = 0; i < LUT_SIZE; i++) {
    data[i * 4] = lut[i]; data[i * 4 + 1] = lut[LUT_SIZE + i]; data[i * 4 + 2] = lut[2 * LUT_SIZE + i];
  }
  const tex = r.uploadFloat(LUT_SIZE, 1, 4, data);
  lutTextures.set(lut, { gl: r.gl, tex });
  return tex;
}

/** One fused pass on GL from src (a document-sized RGBA8 texture) into a new target. */
export function runFusedGl(r: GlRunner, src: { tex: WebGLTexture; w: number; h: number }, srcPremul: boolean,
  items: FusedItem[], inputs: GlInputs[], outPremul: boolean): GlImg {
  const t = r.target(src.w, src.h);
  const prog = r.program(fusedSource(items, inputs));
  const amts = new Float32Array(Math.max(1, items.length));
  items.forEach((it, k) => { amts[k] = it.effect.amount; });
  r.draw(prog, t, (u, bind) => {
    bind('u_src', src.tex);
    u.i('u_inPremul', srcPremul ? 1 : 0);
    u.i('u_outPremul', outPremul ? 1 : 0);
    u.fv('u_amt', amts);
    items.forEach((it, k) => {
      for (const [name, inp] of Object.entries(inputs[k] ?? {})) bindInput(r, bind, `e${k}_${name}`, inp);
      if (it.lut) bind(`e${k}_lut`, lutTexture(r, it.lut));
      else it.impl.uniforms?.(it.state, prefixed(u, k));
    });
  });
  return { kind: 'img', tex: t.tex, w: t.w, h: t.h, scale: 1, target: t };
}
