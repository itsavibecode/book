// Brightness and contrast. Modern (default): brightness bends the midtones with a power curve and
// contrast is an S-curve around mid grey, so neither ever clips black or white. Legacy: the old
// linear shift and stretch, which clips (kept for matching older edits).
import { bool, num } from '../common';
import type { EffectModule, Params } from '../types';
import { buildLut, lutAdjust, signed } from './colour';

/** One channel value through the curve (exported for tests). */
export function brightnessContrastCurve(v: number, brightness: number, contrast: number, legacy: boolean): number {
  let x = v;
  if (legacy) {
    x += brightness / 255;
    const f = contrast >= 0 ? 1 / Math.max(0.01, 1 - contrast / 100) : 1 + contrast / 100;
    return (x - 0.5) * f + 0.5;
  }
  if (brightness !== 0) x = Math.max(0, x) ** (2 ** (-brightness / 100));
  if (contrast > 0) {
    const p = 1 + (2 * contrast) / 100;
    x = x < 0.5 ? 0.5 * (2 * x) ** p : 1 - 0.5 * (2 * (1 - x)) ** p;
  } else if (contrast < 0) {
    x = 0.5 + (x - 0.5) * (1 + contrast / 100);
  }
  return x;
}

export const brightnessContrast: EffectModule = {
  def: {
    type: 'brightnessContrast',
    kind: 'adjust',
    name: 'Brightness and contrast',
    category: 'Tone',
    summary: 'Quick overall lift or punch when the picture looks flat, dull or too dark.',
    params: [
      { key: 'brightness', label: 'Brightness', kind: 'number', min: -150, max: 150, step: 1, default: 0, why: 'Raise it when the picture is too dark overall; lower it when it looks washed out. Modern mode moves the midtones and keeps black and white intact.' },
      { key: 'contrast', label: 'Contrast', kind: 'number', min: -50, max: 100, step: 1, default: 0, why: 'Raise it when the picture looks flat or hazy; lower it to soften a harsh, high-contrast shot.' },
      { key: 'legacy', label: 'Use legacy', kind: 'bool', default: false, why: 'Turn on only to match an older edit: legacy shifts and stretches every value in a straight line, which clips highlights and shadows.' },
    ],
    describe: (p) => `${signed(num(p, 'brightness'))}, ${signed(num(p, 'contrast'))}${bool(p, 'legacy') ? ', legacy' : ''}`,
  },
  impl: lutAdjust((p: Params) => {
    const b = num(p, 'brightness'), c = num(p, 'contrast'), legacy = bool(p, 'legacy');
    return buildLut((_ch, v) => brightnessContrastCurve(v, b, c, legacy));
  }),
};
