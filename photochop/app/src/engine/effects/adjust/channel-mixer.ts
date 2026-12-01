// Channel mixer: each output channel is a weighted sum of the input red, green and blue plus a
// constant, all in percent (-200..200). Keys are '<output><Source>': 'redRed', 'redGreen',
// 'redBlue', 'redConstant', 'greenRed' ... and 'greyRed', 'greyGreen', 'greyBlue', 'greyConstant'
// for the single grey output used when Monochrome is on.
import type { EffectParamSpec } from '../../contract';
import { bool, num } from '../common';
import type { EffectModule, Params } from '../types';

interface S { m: Float32Array; k: [number, number, number] }

export const MIXER_OUTPUTS = ['red', 'green', 'blue', 'grey'] as const;
export const MIXER_SOURCES = ['Red', 'Green', 'Blue', 'Constant'] as const;

const DEFAULTS: Record<string, number> = {
  redRed: 100, greenGreen: 100, blueBlue: 100, greyRed: 40, greyGreen: 40, greyBlue: 20,
};

function specs(out: (typeof MIXER_OUTPUTS)[number]): EffectParamSpec[] {
  const group = out === 'grey' ? 'Monochrome output' : `${out[0].toUpperCase()}${out.slice(1)} output`;
  return MIXER_SOURCES.map((src) => {
    const key = out + src;
    const isConst = src === 'Constant';
    return {
      key, label: isConst ? 'Constant' : src, kind: 'number', min: -200, max: 200, step: 1, unit: '%', default: DEFAULTS[key] ?? 0, group,
      // Monochrome uses the grey row for all three outputs; otherwise the grey row is unused.
      showWhen: { key: 'monochrome', is: out === 'grey' },
      why: isConst
        ? `Adds a flat amount to the ${out} output everywhere: positive lifts its shadows, negative darkens the whole channel.`
        : `How much of the input ${src.toLowerCase()} feeds the ${out} output. Keep a row's total near 100% to hold brightness steady.`,
    };
  });
}

function read(p: Params, key: string): number {
  return num(p, key, DEFAULTS[key] ?? 0) / 100;
}

export const channelMixer: EffectModule = {
  def: {
    type: 'channelMixer',
    kind: 'adjust',
    name: 'Channel mixer',
    category: 'Colour',
    summary: 'Rebuilds each colour channel from the others: creative colour swaps, infrared looks or a custom black and white.',
    editor: 'channelMixer',
    params: [
      { key: 'monochrome', label: 'Monochrome', kind: 'bool', default: false, why: 'Turn on to make a black and white picture from your own mix of red, green and blue (the Monochrome output row).' },
      ...specs('red'), ...specs('green'), ...specs('blue'), ...specs('grey'),
    ],
    describe(p) {
      if (bool(p, 'monochrome')) return `Monochrome ${['Red', 'Green', 'Blue'].map((s) => num(p, `grey${s}`, DEFAULTS[`grey${s}`])).join(' / ')}`;
      return 'Custom mix';
    },
  },
  impl: {
    kind: 'adjust',
    prepare(p: Params): S {
      const outs = bool(p, 'monochrome') ? ['grey', 'grey', 'grey'] : ['red', 'green', 'blue'];
      const m = new Float32Array(9);
      const k: [number, number, number] = [0, 0, 0];
      outs.forEach((o, r) => {
        m[r * 3] = read(p, `${o}Red`); m[r * 3 + 1] = read(p, `${o}Green`); m[r * 3 + 2] = read(p, `${o}Blue`);
        k[r] = read(p, `${o}Constant`);
      });
      return { m, k };
    },
    identity(s: S) {
      const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      return I.every((v, i) => s.m[i] === v) && s.k.every((v) => v === 0);
    },
    cpu(px: Float32Array, n: number, s: S) {
      const m = s.m, k = s.k;
      for (let i = 0; i < n * 4; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        px[i] = m[0] * r + m[1] * g + m[2] * b + k[0];
        px[i + 1] = m[3] * r + m[4] * g + m[5] * b + k[1];
        px[i + 2] = m[6] * r + m[7] * g + m[8] * b + k[2];
      }
    },
    glsl: /* glsl */ `
uniform vec3 $r;
uniform vec3 $g;
uniform vec3 $b;
uniform vec3 $k;
vec3 $apply(vec3 c, float a, ivec2 p) { return vec3(dot($r, c), dot($g, c), dot($b, c)) + $k; }
`,
    uniforms(s: S, u) {
      u.v3('$r', s.m[0], s.m[1], s.m[2]); u.v3('$g', s.m[3], s.m[4], s.m[5]); u.v3('$b', s.m[6], s.m[7], s.m[8]);
      u.v3('$k', s.k[0], s.k[1], s.k[2]);
    },
  },
};
