// Runs a list of Pass objects (types.ts) on the CPU or on WebGL2. The GL side wraps each pass's
// GLSL with accessors for its inputs; the CPU side hands the same inputs to pass.cpu. Both write
// RGBA8, so intermediate rounding matches.
import type { Rect } from '../types';
import type { GlRunner, Target } from './gl-runner';
import { GLSL_HELPERS } from './glsl';
import { newImg, scaledRegion, scaledSize } from './img';
import type { FieldImg, Img, Lut3, Pass, PassInput, PassInputs } from './types';

// ----- GL input handles -----

export type GlInput =
  | { kind: 'img'; tex: WebGLTexture; w: number; h: number; scale: number }
  | { kind: 'field'; tex: WebGLTexture; w: number; h: number; channels: 1 | 2 | 3 | 4; scale: number; x?: number; y?: number; fill?: ArrayLike<number> }
  | { kind: 'lut3'; tex: WebGLTexture; size: number };

export type GlInputs = Record<string, GlInput>;

/** A pass output on GL: an RGBA8 target covering the whole (scaled) document. */
export interface GlImg { kind: 'img'; tex: WebGLTexture; w: number; h: number; scale: number; target: Target }

export const GLSL_HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
out vec4 o;
`;

/** GLSL accessors for one input (see the Pass docs in types.ts). */
export function accessorGlsl(name: string, kind: GlInput['kind']): string {
  if (kind === 'lut3') {
    return `uniform highp sampler3D ${name}_tex;
uniform int ${name}_n;
vec3 ${name}(vec3 c) {
  int top = max(${name}_n - 2, 0);
  vec3 f = clamp(c, 0.0, 1.0) * float(${name}_n - 1);
  ivec3 a = min(ivec3(floor(f)), ivec3(top));
  ivec3 b = min(a + 1, ivec3(${name}_n - 1));
  vec3 t = f - vec3(a);
  vec3 c00 = mix(texelFetch(${name}_tex, ivec3(a.x, a.y, a.z), 0).rgb, texelFetch(${name}_tex, ivec3(b.x, a.y, a.z), 0).rgb, t.x);
  vec3 c10 = mix(texelFetch(${name}_tex, ivec3(a.x, b.y, a.z), 0).rgb, texelFetch(${name}_tex, ivec3(b.x, b.y, a.z), 0).rgb, t.x);
  vec3 c01 = mix(texelFetch(${name}_tex, ivec3(a.x, a.y, b.z), 0).rgb, texelFetch(${name}_tex, ivec3(b.x, a.y, b.z), 0).rgb, t.x);
  vec3 c11 = mix(texelFetch(${name}_tex, ivec3(a.x, b.y, b.z), 0).rgb, texelFetch(${name}_tex, ivec3(b.x, b.y, b.z), 0).rgb, t.x);
  return mix(mix(c00, c10, t.y), mix(c01, c11, t.y), t.z);
}
`;
  }
  const outside = kind === 'field' ? `${name}_fill` : 'vec4(0.0)';
  return `uniform highp sampler2D ${name}_tex;
uniform ivec2 ${name}_size;
uniform ivec2 ${name}_off;
${kind === 'field' ? `uniform vec4 ${name}_fill;
` : ''}vec4 ${name}(ivec2 p) {
  ivec2 q = p - ${name}_off;
  if (q.x < 0 || q.y < 0 || q.x >= ${name}_size.x || q.y >= ${name}_size.y) return ${outside};
  return texelFetch(${name}_tex, q, 0);
}
vec4 ${name}_bl(vec2 q) {
  vec2 f = q - 0.5;
  vec2 i = floor(f);
  vec2 t = f - i;
  ivec2 b = ivec2(i);
  return mix(mix(${name}(b), ${name}(b + ivec2(1, 0)), t.x), mix(${name}(b + ivec2(0, 1)), ${name}(b + ivec2(1, 1)), t.x), t.y);
}
`;
}

/** Binds one input's texture and size uniforms for the draw in progress. */
export function bindInput(r: GlRunner, bind: (name: string, tex: WebGLTexture, is3d?: boolean) => void, name: string, inp: GlInput): void {
  if (inp.kind === 'lut3') {
    bind(`${name}_tex`, inp.tex, true);
    r.uniforms.i(`${name}_n`, inp.size);
  } else {
    bind(`${name}_tex`, inp.tex);
    r.iv2(`${name}_size`, inp.w, inp.h);
    if (inp.kind === 'field') {
      r.iv2(`${name}_off`, inp.x ?? 0, inp.y ?? 0);
      const f = inp.fill;
      r.uniforms.v4(`${name}_fill`, f?.[0] ?? 0, f?.[1] ?? 0, f?.[2] ?? 0, f?.[3] ?? 0);
    } else {
      r.iv2(`${name}_off`, 0, 0);
    }
  }
}

const sourceCache = new Map<string, string>();

function passSource(pass: Pass, inputs: GlInputs): string {
  const sig = pass.inputs.map((n) => `${n}:${inputs[n]?.kind}`).join(',');
  const key = `${sig}\n${pass.glsl}`;
  let src = sourceCache.get(key);
  if (!src) {
    src = GLSL_HEADER + GLSL_HELPERS + pass.inputs.map((n) => accessorGlsl(n, inputs[n].kind)).join('')
      + pass.glsl + '\nvoid main() { o = run(ivec2(gl_FragCoord.xy)); }\n';
    sourceCache.set(key, src);
  }
  return src;
}

/**
 * Runs passes on GL. `inputs` holds 'src' and any aux; each pass output is added under its name.
 * Returns the last pass's output; every intermediate target is released before returning.
 */
export function runPassesGl(r: GlRunner, passes: Pass[], inputs: GlInputs, docW: number, docH: number): GlImg {
  const kept: Record<string, GlImg> = {};
  return runGl(r, passes, inputs, docW, docH, [], kept);
}

/**
 * runPassesGl that also keeps the outputs of the named passes (multi-picture styles). Returns them
 * by name; the caller releases their targets. Every other intermediate is released. The last
 * pass is always kept, under its own name.
 */
export function runPassesGlKeep(r: GlRunner, passes: Pass[], inputs: GlInputs, docW: number, docH: number, keep: readonly string[]): Record<string, GlImg> {
  const kept: Record<string, GlImg> = {};
  const last = runGl(r, passes, inputs, docW, docH, keep, kept);
  kept[passes[passes.length - 1].name] = last;
  return kept;
}

function runGl(r: GlRunner, passes: Pass[], inputs: GlInputs, docW: number, docH: number, keep: readonly string[], kept: Record<string, GlImg>): GlImg {
  const have: GlInputs = { ...inputs };
  const made: GlImg[] = [];
  let last: GlImg | null = null;
  for (const pass of passes) {
    for (const n of pass.inputs) if (!have[n]) throw new Error(`Effect pass '${pass.name}' reads '${n}', which nothing produced`);
    const scale = pass.scale ?? 1;
    const size = scaledSize(docW, docH, scale);
    const t = r.target(size.w, size.h);
    const prog = r.program(passSource(pass, have));
    r.draw(prog, t, (u, bind) => {
      for (const n of pass.inputs) bindInput(r, bind, n, have[n]);
      pass.uniforms?.(u);
    });
    last = { kind: 'img', tex: t.tex, w: t.w, h: t.h, scale, target: t };
    have[pass.name] = last;
    made.push(last);
  }
  if (!last) throw new Error('An effect produced no passes');
  for (const m of made) {
    if (m === last) continue;
    const name = passes[made.indexOf(m)].name;
    if (keep.includes(name)) kept[name] = m;
    else r.release(m.target);
  }
  return last;
}

/**
 * Runs passes on the CPU. region is the document-space area where the result can be non-empty
 * (each pass output covers it at the pass's scale). Returns the last pass's output. When
 * `outputs` is given, every pass output is also stored in it by pass name (multi-picture styles).
 */
export function runPassesCpu(passes: Pass[], inputs: PassInputs, region: Rect, docW: number, docH: number, outputs?: Record<string, Img>): Img {
  const have: PassInputs = { ...inputs };
  let last: Img | null = null;
  for (const pass of passes) {
    for (const n of pass.inputs) if (!have[n]) throw new Error(`Effect pass '${pass.name}' reads '${n}', which nothing produced`);
    if (pass.cpuSkip) {
      last = have[pass.inputs[0]] as Img;
      have[pass.name] = last;
      continue;
    }
    const scale = pass.scale ?? 1;
    let r = scaledRegion(region, scale, docW, docH);
    if (pass.grow && pass.grow > 0 && r.w > 0 && r.h > 0) {
      const g = Math.ceil(pass.grow), s = scaledSize(docW, docH, scale);
      const x0 = Math.max(0, r.x - g), y0 = Math.max(0, r.y - g);
      r = { x: x0, y: y0, w: Math.min(s.w, r.x + r.w + g) - x0, h: Math.min(s.h, r.y + r.h + g) - y0 };
    }
    const out = newImg(r.x, r.y, r.w, r.h, scale);
    const view: PassInputs = {};
    for (const n of pass.inputs) view[n] = have[n];
    if (out.w > 0 && out.h > 0) pass.cpu(out, view);
    have[pass.name] = out;
    last = out;
  }
  if (!last) throw new Error('An effect produced no passes');
  if (outputs) for (const p of passes) outputs[p.name] = have[p.name] as Img;
  return last;
}

/**
 * What a list of passes computes, as text: names, inputs, scales, GLSL and the uniform values the
 * passes set. Two lists with the same signature produce the same output from the same inputs
 * (GL output is fully determined by these, and the CPU must match GL). Used to cache pre() outputs.
 */
export function passesSig(passes: Pass[]): string {
  const parts: string[] = [];
  const rec = (name: string, v: ArrayLike<number> | number) => { parts.push(`${name}=${typeof v === 'number' ? v : Array.from(v).join(',')}`); };
  const u = {
    f: rec, i: rec, ui: rec, fv: rec, v4v: rec, mat3: rec,
    v2: (n: string, a: number, b: number) => rec(n, [a, b]),
    v3: (n: string, a: number, b: number, c: number) => rec(n, [a, b, c]),
    v4: (n: string, a: number, b: number, c: number, d: number) => rec(n, [a, b, c, d]),
  };
  for (const p of passes) {
    parts.push(`#${p.name}<${p.inputs.join(',')}@${p.scale ?? 1}+${p.grow ?? 0}\n${p.glsl}`);
    p.uniforms?.(u);
  }
  return parts.join('|');
}

export function isImg(v: PassInput | undefined): v is Img {
  return !!v && 'data' in v && v.data instanceof Uint8ClampedArray;
}

export function isField(v: PassInput | undefined): v is FieldImg {
  return !!v && 'channels' in v;
}

export function isLut(v: PassInput | undefined): v is Lut3 {
  return !!v && 'size' in v && !('w' in v);
}
