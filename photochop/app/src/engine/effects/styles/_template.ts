// TEMPLATE (not registered): how a layer style is written. Copy this file to e.g. stroke.ts,
// rename, delete what you do not need, and list the export in ./index.ts. Effect files must not
// import ../registry.ts. Reference implementation: ../builtin/drop-shadow.ts.
//
// Rules of the style kind (effects/types.ts StyleImpl):
//  - Passes read 'src' = the layer after its adjust and filter effects (PREMULTIPLIED, before
//    fill opacity), and 'dist' when usesDistance() is true. The last pass returns the style's
//    picture as STRAIGHT RGBA8 (colour + coverage); the compositor applies the blend mode from
//    blend() and the opacity from effect.amount.
//  - placement 'under' draws straight into the backdrop before the layer (drop shadow, outer
//    glow); 'over' draws onto the layer's content inside the layer (everything else). Order is
//    Photoshop's fixed order via STYLE_ORDER, whatever the list order.
//  - Interior styles must limit themselves to the content's alpha (multiply by src(p).a).
//  - 'dist' is ONE exact distance field per layer alpha, shared by every style on the layer:
//    .x = inside distance (px to the nearest outside pixel), .y = outside distance; outside its
//    region it reads (0, 1e6). Thresholded at 50 percent alpha, so add your own half-pixel
//    anti-aliasing (clamp(w + 0.5 - d, 0, 1)).
//  - reach(): how far outside the content the style can draw. Angle-based styles read the
//    document's light through lightAngle(p, env) in ../common.ts ('useGlobalLight' param).
import { BLEND_OPTIONS, blendMode, color, num } from '../common';
import { STYLE_ORDER, type EffectModule, type FieldImg, type Img, type Params, type Pass } from '../types';
import type { BlendMode, RGBA } from '../../types';

interface State { size: number; rgba: RGBA; mode: BlendMode }

/** One pass: an inside band `size` px wide, anti-aliased, limited to the content alpha. */
function bandPass(s: State): Pass {
  return {
    name: 'band', inputs: ['src', 'dist'],
    glsl: `uniform float u_size;
uniform vec4 u_rgba;
vec4 run(ivec2 p) {
  float a = src(p).a;
  if (a <= 0.0) return vec4(u_rgba.rgb, 0.0);
  float cover = clamp(u_size + 0.5 - dist(p).x, 0.0, 1.0);
  return vec4(u_rgba.rgb, cover * a * u_rgba.a);
}`,
    uniforms(u) { u.f('u_size', s.size); u.v4('u_rgba', s.rgba[0] / 255, s.rgba[1] / 255, s.rgba[2] / 255, s.rgba[3] / 255); },
    cpu(out, inp) {
      const src = inp.src as Img, dist = inp.dist as FieldImg;
      for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
        const gx = x + out.x, gy = y + out.y, o = (y * out.w + x) * 4;
        out.data[o] = s.rgba[0]; out.data[o + 1] = s.rgba[1]; out.data[o + 2] = s.rgba[2];
        const sx = gx - src.x, sy = gy - src.y;
        const a = sx < 0 || sy < 0 || sx >= src.w || sy >= src.h ? 0 : src.data[(sy * src.w + sx) * 4 + 3] / 255;
        if (a <= 0) continue;
        const fx = gx - dist.x, fy = gy - dist.y;
        const d = fx < 0 || fy < 0 || fx >= dist.w || fy >= dist.h ? 0 : dist.data[(fy * dist.w + fx) * 2];
        out.data[o + 3] = Math.min(1, Math.max(0, s.size + 0.5 - d)) * a * (s.rgba[3] / 255) * 255;
      }
    },
  };
}

export const exampleInsideBand: EffectModule = {
  def: {
    type: 'exampleInsideBand',
    kind: 'style',
    name: 'Example inside band',
    category: 'Layer style',
    summary: 'A coloured band just inside the layer edge.',
    multiple: true,
    params: [
      { key: 'mode', label: 'Blend mode', kind: 'select', options: BLEND_OPTIONS, default: 'normal', why: 'Normal paints the band flat; Overlay or Soft light lets the layer show through it.' },
      { key: 'color', label: 'Colour', kind: 'color', default: [255, 255, 255, 255], why: 'A light band reads as a rim light; a dark one as a vignette on the shape.' },
      { key: 'size', label: 'Size', kind: 'number', min: 0, max: 250, step: 1, unit: 'px', default: 4, scalesWithSize: true, why: 'How far the band reaches into the layer from its edge.' },
    ],
    describe: (p) => `${num(p, 'size')} px`,
  },
  impl: {
    kind: 'style',
    placement: 'over',
    order: STYLE_ORDER.stroke,
    prepare: (p: Params): State => ({ size: Math.max(0, num(p, 'size', 4)), rgba: color(p, 'color', [255, 255, 255, 255]), mode: blendMode(p, 'mode', 'normal') }),
    identity: (s: State) => s.size <= 0,
    // Inside only: nothing is drawn outside the content.
    reach: () => 0,
    usesDistance: () => true,
    blend: (s: State) => s.mode,
    passes: (s: State) => [bandPass(s)],
  },
};
