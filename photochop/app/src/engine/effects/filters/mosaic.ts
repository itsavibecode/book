// Mosaic: Pixelate's block averages drawn as tiles with grout lines between them; the grout is
// faded with each tile's own alpha, so it never shows where the layer is transparent.
import { color as colorParam, num } from '../common';
import type { EffectModule, Params } from '../types';
import { downPass, fmt, intParam } from './_shared';
import { blockPass } from './pixelate';

interface MosaicState { size: number; g0: number; g1: number; grout: [number, number, number, number] }

export const mosaic: EffectModule = {
  def: {
    type: 'mosaic', kind: 'filter', name: 'Mosaic', category: 'Pixelate',
    summary: 'Square tiles of averaged colour separated by grout lines, like a tiled wall.',
    params: [
      { key: 'size', label: 'Tile size', kind: 'number', min: 4, max: 200, step: 1, unit: 'px', default: 16, scalesWithSize: true, why: 'Width of each tile including its grout. Smaller tiles keep the subject recognisable.' },
      { key: 'grout', label: 'Grout width', kind: 'number', min: 0, max: 20, step: 1, unit: 'px', default: 2, scalesWithSize: true, why: 'Thickness of the lines between tiles. 0 gives plain pixelation.' },
      { key: 'groutColor', label: 'Grout colour', kind: 'color', default: [40, 40, 40, 255], why: 'Colour of the lines. Dark grout makes tiles pop; light grout looks like a bathroom wall.' },
    ],
    describe: (p) => `${fmt(num(p, 'size'))} px, grout ${fmt(num(p, 'grout'))} px`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): MosaicState => {
      const size = intParam(p, 'size', 16, 4, 200), g = Math.min(intParam(p, 'grout', 2, 0, 20), size - 1);
      return { size, g0: g >> 1, g1: g - (g >> 1), grout: colorParam(p, 'groutColor', [40, 40, 40, 255]) };
    },
    reach: (s: MosaicState) => s.size,
    expandsAlpha: () => true,
    passes: (s: MosaicState) => [downPass('src', 'cells', s.size), blockPass(s.size, s.g0, s.g1, s.grout)],
  },
};
