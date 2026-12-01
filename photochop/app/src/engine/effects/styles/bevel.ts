// Bevel and emboss: shading from a height field (./bevel-height.ts) lit by a directional light.
// The surface normal is n = normalise(-dh/dx x depth, -dh/dy x depth, 1) from central differences;
// with the light L = (cos alt cos a, -cos alt sin a, sin alt) and flat = sin alt (a level
// surface), highlight = (n.L - flat) / (1 - flat) and shadow = (flat - n.L) / flat, each 0..1.
//
// A pixel is either lit or shaded (never both), so:
//  - highlight mode == shadow mode: one picture in that mode, each part with its own colour;
//  - otherwise two pictures (StyleImpl.pictures): the shade pass writes both strengths, then a
//    shadow picture and a highlight picture, each composited with its own blend mode.
// Both are exact for any colours and modes.
import { BLEND_OPTIONS, blendMode, bool, color, lightAngle, num } from '../common';
import { STYLE_ORDER, type EffectEnv, type EffectModule, type FieldImg, type Img, type Params, type Pass } from '../types';
import type { BlendMode } from '../../types';
import { bandOf, BEVEL_STYLES, blurTaps, floatView, heightAt, heightBlurPasses, HEIGHT_GLSL, heightUniforms, signedDistance, type HeightSpec } from './bevel-height';
import { alphaAt, clampNum, colourParam, distAt, lightParams, str } from './shared';

interface State {
  h: HeightSpec;
  sigma: number;
  depth: number;
  light: [number, number, number];
  /** rgb 0..255 and strength scale (opacity x colour alpha). */
  hi: [number, number, number, number];
  sh: [number, number, number, number];
  hiMode: BlendMode;
  shMode: BlendMode;
}

function prepare(p: Params, env: EffectEnv): State {
  const style = Math.max(0, BEVEL_STYLES.indexOf(str(p, 'style', BEVEL_STYLES, 'innerBevel') as typeof BEVEL_STYLES[number]));
  const smooth = str(p, 'technique', ['smooth', 'chiselHard'], 'smooth') === 'smooth';
  const size = Math.max(0, num(p, 'size', 5)), soften = Math.max(0, num(p, 'soften', 0));
  const down = str(p, 'direction', ['up', 'down'], 'up') === 'down';
  const a = (lightAngle(p, env) * Math.PI) / 180;
  const altDeg = bool(p, 'useGlobalLight', true) ? env.globalLight.altitude : num(p, 'altitude', 30);
  const alt = (clampNum(altDeg, 0, 90) * Math.PI) / 180;
  const hiMode = blendMode(p, 'highlightMode', 'screen'), shMode = blendMode(p, 'shadowMode', 'multiply');
  const hc = color(p, 'highlightColor', [255, 255, 255, 255]), sc = color(p, 'shadowColor', [0, 0, 0, 255]);
  const ho = clampNum(num(p, 'highlightOpacity', 75), 0, 100) / 100, so = clampNum(num(p, 'shadowOpacity', 75), 0, 100) / 100;
  const hi: State['hi'] = [hc[0], hc[1], hc[2], ho * (hc[3] / 255)];
  const sh: State['sh'] = [sc[0], sc[1], sc[2], so * (sc[3] / 255)];
  return {
    h: { style, smooth, size },
    sigma: soften * 0.5 + (smooth ? 0.75 : 0),
    depth: (clampNum(num(p, 'depth', 100), 1, 1000) / 100) * (down ? -1 : 1),
    light: [Math.cos(alt) * Math.cos(a), -Math.cos(alt) * Math.sin(a), Math.sin(alt)],
    hi, sh, hiMode, shMode,
  };
}

const split = (s: State) => s.hiMode !== s.shMode;

function shadePass(s: State): Pass {
  const blur = blurTaps(s.sigma) > 0;
  const H = blur ? 'unpackF(bv(q))' : 'bevelH(sdOf(dist(q)))';
  const [lx, ly, lz] = s.light, flat = lz;
  const hiA = s.hi[3], shA = s.sh[3];
  // Farther than this from the band, every neighbour has the same height: the surface is level,
  // highlight and shadow are exactly 0, and the pixel is skipped (same rule on both paths).
  const [lo, hiB] = bandOf(s.h), margin = 2 * blurTaps(s.sigma) + 3;
  // Split modes: this pass writes the strengths (r = highlight, g = shadow), picturePass colours them.
  const sp = split(s);
  return {
    name: 'bevel', inputs: ['src', 'dist', ...(blur ? ['bv'] : [])],
    glsl: `${HEIGHT_GLSL}
uniform float u_depth;
uniform vec3 u_light;
uniform vec4 u_hi;
uniform vec4 u_sh;
uniform vec2 u_band;
uniform int u_split;
float hAt(ivec2 q) { return ${H}; }
vec4 run(ivec2 p) {
  float a = src(p).a;
  vec4 d = dist(p);
  float band = d.x > 0.0 ? 1.0 : clamp(u_hsize + 0.5 - d.y, 0.0, 1.0);
  float cov = u_hstyle == 0 ? a : u_hstyle == 1 ? (1.0 - a) * band : max(a, band);
  if (cov <= 0.0) return vec4(0.0);
  float sd = sdOf(d);
  if (sd < u_band.x || sd > u_band.y) return vec4(0.0);
  float gx = (hAt(p + ivec2(1, 0)) - hAt(p - ivec2(1, 0))) * 0.5;
  float gy = (hAt(p + ivec2(0, 1)) - hAt(p - ivec2(0, 1))) * 0.5;
  vec3 n = normalize(vec3(-gx * u_depth, -gy * u_depth, 1.0));
  float l = dot(n, u_light), f = u_light.z;
  float kh = clamp((l - f) / max(1.0 - f, 1e-3), 0.0, 1.0) * u_hi.a;
  float ks = clamp((f - l) / max(f, 1e-3), 0.0, 1.0) * u_sh.a;
  if (u_split == 1) return vec4(kh * cov, ks * cov, 0.0, 1.0);
  if (kh >= ks) return vec4(u_hi.rgb, kh * cov);
  return vec4(u_sh.rgb, ks * cov);
}`,
    uniforms(u) {
      u.i('u_split', sp ? 1 : 0);
      heightUniforms(s.h, u);
      u.f('u_depth', s.depth);
      u.v3('u_light', lx, ly, lz);
      u.v4('u_hi', s.hi[0] / 255, s.hi[1] / 255, s.hi[2] / 255, hiA);
      u.v4('u_sh', s.sh[0] / 255, s.sh[1] / 255, s.sh[2] / 255, shA);
      u.v2('u_band', lo - margin, hiB + margin);
    },
    cpu(out, inp) {
      const src = inp.src as Img, dist = inp.dist as FieldImg, bv = inp.bv as Img | undefined;
      const bf = bv ? floatView(bv) : null;
      const hAt = (x: number, y: number) => {
        if (!bv || !bf) return heightAt(s.h, dist, x, y);
        const lx = x - bv.x, ly = y - bv.y;
        return lx < 0 || ly < 0 || lx >= bv.w || ly >= bv.h ? 0 : bf[ly * bv.w + lx];
      };
      const style = s.h.style, size = s.h.size;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, a = alphaAt(src, gx, gy);
          const dIn = distAt(dist, gx, gy, 0), dOut = distAt(dist, gx, gy, 1);
          const band = dIn > 0 ? 1 : clampNum(size + 0.5 - dOut, 0, 1);
          const cov = style === 0 ? a : style === 1 ? (1 - a) * band : Math.max(a, band);
          if (cov <= 0) continue;
          const sd = signedDistance(dIn, dOut);
          if (sd < lo - margin || sd > hiB + margin) continue;
          const dx = (hAt(gx + 1, gy) - hAt(gx - 1, gy)) * 0.5, dy = (hAt(gx, gy + 1) - hAt(gx, gy - 1)) * 0.5;
          const nx = -dx * s.depth, ny = -dy * s.depth, inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
          const l = (nx * lx + ny * ly + lz) * inv;
          const kh = clampNum((l - flat) / Math.max(1 - flat, 1e-3), 0, 1) * hiA;
          const ks = clampNum((flat - l) / Math.max(flat, 1e-3), 0, 1) * shA;
          if (sp) {
            out.data[o] = kh * cov * 255; out.data[o + 1] = ks * cov * 255; out.data[o + 3] = 255;
            continue;
          }
          const c = kh >= ks ? s.hi : s.sh, k = kh >= ks ? kh : ks;
          out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2]; out.data[o + 3] = k * cov * 255;
        }
      }
    },
  };
}

/** One straight picture from the strengths the split shade pass wrote: channel 0 highlight, 1 shadow. */
function picturePass(name: string, ch: 0 | 1, c: [number, number, number, number]): Pass {
  return {
    name, inputs: ['bevel'],
    glsl: `uniform vec3 u_c;
vec4 run(ivec2 p) { float k = bevel(p)[${ch}]; return k > 0.0 ? vec4(u_c, k) : vec4(0.0); }`,
    uniforms(u) { u.v3('u_c', c[0] / 255, c[1] / 255, c[2] / 255); },
    cpu(out, inp) {
      const b = inp.bevel as Img;
      const x0 = Math.max(out.x, b.x), x1 = Math.min(out.x + out.w, b.x + b.w);
      const y0 = Math.max(out.y, b.y), y1 = Math.min(out.y + out.h, b.y + b.h);
      for (let y = y0; y < y1; y++) {
        let i = ((y - b.y) * b.w + (x0 - b.x)) * 4 + ch, o = ((y - out.y) * out.w + (x0 - out.x)) * 4;
        for (let x = x0; x < x1; x++, i += 4, o += 4) {
          const k = b.data[i];
          if (k === 0) continue;
          out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2]; out.data[o + 3] = k;
        }
      }
    },
  };
}

function passes(s: State): Pass[] {
  const out = [...(blurTaps(s.sigma) > 0 ? heightBlurPasses(s.h, s.sigma) : []), shadePass(s)];
  if (split(s)) out.push(picturePass('bevel_sh', 1, s.sh), picturePass('bevel_hi', 0, s.hi));
  return out;
}

const STYLE_LABEL: Record<string, string> = { innerBevel: 'Inner bevel', outerBevel: 'Outer bevel', emboss: 'Emboss', pillowEmboss: 'Pillow emboss' };

export const bevel: EffectModule = {
  def: {
    type: 'bevel',
    kind: 'style',
    name: 'Bevel and emboss',
    category: 'Layer style',
    summary: 'Lights the layer\'s edges so it looks raised, carved or stamped: buttons, chiselled text, embossed logos.',
    params: [
      { key: 'style', label: 'Style', kind: 'select', options: [['innerBevel', 'Inner bevel'], ['outerBevel', 'Outer bevel'], ['emboss', 'Emboss'], ['pillowEmboss', 'Pillow emboss']], default: 'innerBevel', group: 'Structure', why: 'Inner bevel shapes the layer itself; Outer bevel the area round it; Emboss both; Pillow emboss presses the edge into the surface.' },
      { key: 'technique', label: 'Technique', kind: 'select', options: [['smooth', 'Smooth'], ['chiselHard', 'Chisel hard']], default: 'smooth', group: 'Structure', why: 'Smooth rounds the edge; Chisel hard keeps a crisp, carved slope with sharp ridges.' },
      { key: 'depth', label: 'Depth', kind: 'number', min: 1, max: 1000, step: 1, unit: '%', default: 100, group: 'Structure', why: 'Steepness of the slope: higher makes the light and shade stronger.' },
      { key: 'direction', label: 'Direction', kind: 'select', options: [['up', 'Up'], ['down', 'Down']], default: 'up', group: 'Structure', why: 'Up raises the shape towards the light; Down sinks it, swapping where light and shade fall.' },
      { key: 'size', label: 'Size', kind: 'number', min: 0, max: 250, step: 1, unit: 'px', default: 5, scalesWithSize: true, group: 'Structure', why: 'Width of the sloped edge.' },
      { key: 'soften', label: 'Soften', kind: 'number', min: 0, max: 16, step: 1, unit: 'px', default: 0, scalesWithSize: true, group: 'Structure', why: 'Blurs the surface to remove facets and ridges, for a softer, moulded look.' },
      ...lightParams('Shading'),
      { key: 'altitude', label: 'Altitude', kind: 'number', min: 0, max: 90, step: 1, unit: 'deg', default: 30, group: 'Shading', showWhen: { key: 'useGlobalLight', is: false }, why: 'Height of the light above the surface: low light gives strong contrast, high light flattens it. Used when global light is off.' },
      { key: 'highlightMode', label: 'Highlight mode', kind: 'select', options: BLEND_OPTIONS, default: 'screen', group: 'Shading', why: 'How the highlight mixes in. Screen only lightens.' },
      colourParam([255, 255, 255, 255], 'Colour of the lit slopes. A warm tint suggests sunlight.', 'highlightColor', 'Highlight colour', 'Shading'),
      { key: 'highlightOpacity', label: 'Highlight opacity', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 75, group: 'Shading', why: 'Strength of the highlight on its own, without changing the shadow.' },
      { key: 'shadowMode', label: 'Shadow mode', kind: 'select', options: BLEND_OPTIONS, default: 'multiply', group: 'Shading', why: 'How the shadow mixes in. Multiply only darkens.' },
      colourParam([0, 0, 0, 255], 'Colour of the slopes facing away from the light. A cool tint reads as sky light in the shade.', 'shadowColor', 'Shadow colour', 'Shading'),
      { key: 'shadowOpacity', label: 'Shadow opacity', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 75, group: 'Shading', why: 'Strength of the shadow on its own, without changing the highlight.' },
    ],
    describe: (p) => `${STYLE_LABEL[typeof p.style === 'string' ? p.style : 'innerBevel'] ?? 'Inner bevel'}, ${Math.round(num(p, 'size', 5))} px`,
  },
  impl: {
    kind: 'style',
    placement: 'over',
    order: STYLE_ORDER.bevel,
    prepare,
    identity: (s: State) => s.h.size <= 0 || (s.hi[3] <= 0 && s.sh[3] <= 0),
    reach: (s: State) => Math.ceil((s.h.style === 0 ? 0 : s.h.size) + blurTaps(s.sigma) + 2),
    usesDistance: () => true,
    blend: (s: State) => s.hiMode,
    // Different highlight and shadow modes: shadow then highlight, each in its own mode.
    pictures: (s: State) => (split(s) ? [{ pass: 'bevel_sh', blend: s.shMode }, { pass: 'bevel_hi', blend: s.hiMode }] : undefined),
    passes,
  },
};
