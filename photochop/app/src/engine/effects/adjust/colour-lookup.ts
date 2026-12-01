// Colour lookup: maps every colour through a 3D LUT asset (from a .cube file, see ../lut.ts) with
// trilinear sampling on both paths (img.ts lut3 and the generated GLSL accessor). Identity while
// no asset is chosen; when the referenced asset is missing or not a LUT, the stack skips the
// effect (aux declares assetKind 'lut').
import type { EffectModule, Lut3, Params } from '../types';
import { lut3 } from '../img';

interface S { id: string }

function assetId(p: Params): string {
  const v = p.lut;
  return v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { asset?: unknown }).asset === 'string' ? (v as { asset: string }).asset : '';
}

export const colourLookup: EffectModule = {
  def: {
    type: 'colourLookup',
    kind: 'adjust',
    name: 'Colour lookup',
    category: 'Colour',
    summary: 'Applies a film or grading look from a .cube LUT file.',
    editor: 'lut',
    params: [
      { key: 'lut', label: 'Lookup table', kind: 'asset', assetKind: 'lut', default: { asset: '' }, why: 'Load a .cube file from a grading tool or camera maker; the look applies to every colour. Lower the effect amount to blend it with the original.' },
    ],
    describe: (p) => (assetId(p) ? 'LUT' : 'No LUT chosen'),
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): S => ({ id: assetId(p) }),
    identity: (s: S) => !s.id,
    aux: (s: S) => [{ name: 'cube', kind: 'asset', id: s.id, assetKind: 'lut' }],
    cpu(px, n, _s, ctx) {
      const cube = ctx.inputs.cube as Lut3;
      for (let i = 0; i < n * 4; i += 4) lut3(cube, px[i], px[i + 1], px[i + 2], px, i);
    },
    glsl: /* glsl */ `
vec3 $apply(vec3 c, float a, ivec2 p) { return $cube(c); }
`,
  },
};
