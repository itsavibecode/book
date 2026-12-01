// Motion blur: the average of evenly spaced samples along a line through each pixel. A line of
// M = 4^n samples is built as n passes of 4 bilinear taps whose spacing grows fourfold each pass
// (the taps of the passes combine into every one of the M positions exactly once), so the cost
// grows with log(distance) instead of distance on both paths. Streaks over 96 px run at reduced
// resolution.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { clampNum, DEG, downPass, fmt, img, reduceFactor, tapsCpu, upPass } from './_shared';

interface State { angle: number; distance: number }

const QUARTERS = [0.25, 0.25, 0.25, 0.25];

/**
 * Four taps along `step` (a document-pixel vector) centred on each pixel:
 * out = (in(q - 1.5 s) + in(q - 0.5 s) + in(q + 0.5 s) + in(q + 1.5 s)) / 4.
 */
export function lineTapsPass(input: string, output: string, sx: number, sy: number, scale = 1): Pass {
  return {
    name: output, inputs: [input], scale,
    glsl: `uniform vec2 u_step;
vec4 run(ivec2 p) {
  vec2 q = vec2(p) + 0.5;
  return 0.25 * (${input}_bl(q - 1.5 * u_step) + ${input}_bl(q - 0.5 * u_step) + ${input}_bl(q + 0.5 * u_step) + ${input}_bl(q + 1.5 * u_step));
}`,
    uniforms(u) { u.v2('u_step', sx, sy); },
    cpu(out, inp) {
      tapsCpu(out, img(inp, input), [-1.5 * sx, -0.5 * sx, 0.5 * sx, 1.5 * sx], [-1.5 * sy, -0.5 * sy, 0.5 * sy, 1.5 * sy], QUARTERS);
    },
  };
}

/** Passes averaging 4^n samples spread evenly over `length` px along (dx, dy) (a unit vector). */
export function linePasses(input: string, output: string, dx: number, dy: number, length: number, scale = 1): Pass[] {
  const n = Math.max(1, Math.ceil(Math.log(Math.max(2, length)) / Math.log(4)));
  const m = 4 ** n, spacing = length / (m - 1);
  const out: Pass[] = [];
  let prev = input;
  for (let k = 0; k < n; k++) {
    const step = spacing * 4 ** k, name = k === n - 1 ? output : `${output}_${k}`;
    out.push(lineTapsPass(prev, name, dx * step, dy * step, scale));
    prev = name;
  }
  return out;
}

/** Streaks longer than this run at reduced resolution (at most 1/4; the sideways softening is tiny next to the streak). */
const FULL_RES_LIMIT = 96;

export function motionFactor(distance: number): number {
  return Math.min(4, reduceFactor(distance, FULL_RES_LIMIT));
}

function motionPasses(s: State): Pass[] {
  const dx = Math.cos(s.angle * DEG), dy = -Math.sin(s.angle * DEG), f = motionFactor(s.distance);
  if (f === 1) return linePasses('src', 'streaked', dx, dy, s.distance);
  return [downPass('src', 'small', f), ...linePasses('small', 'streak_s', dx, dy, s.distance / f, f), upPass('streak_s', 'streaked', f)];
}

export const motionBlur: EffectModule = {
  def: {
    type: 'motionBlur', kind: 'filter', name: 'Motion blur', category: 'Blur',
    summary: 'Streaks the layer along one direction, like a subject moving during a long exposure.',
    params: [
      { key: 'angle', label: 'Angle', kind: 'angle', min: -180, max: 180, step: 1, unit: '°', default: 0, why: 'The direction of travel. 0 streaks left and right, 90 up and down.' },
      {
        key: 'distance', label: 'Distance', kind: 'number', min: 0, max: 1000, step: 1, unit: 'px', default: 20, scalesWithSize: true,
        why: 'How far the subject moved while the shutter was open. Longer streaks read as more speed.',
      },
    ],
    describe: (p) => `${fmt(num(p, 'distance'))} px, ${fmt(num(p, 'angle'))}°`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ angle: clampNum(p, 'angle', 0, -180, 180), distance: clampNum(p, 'distance', 20, 0, 1000) }),
    identity: (s: State) => s.distance < 1,
    reach: (s: State) => Math.ceil(s.distance / 2) + 3 * motionFactor(s.distance) + 1,
    expandsAlpha: () => true,
    passes: (s: State) => motionPasses(s),
  },
};
