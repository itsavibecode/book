// Pure maths behind the adjustments: curves spline, levels edge cases, .cube parsing, hue range
// weights, selective colour masks and the auto corrections on synthetic histograms.
import { describe, expect, it } from 'vitest';
import { cleanPoints, monotoneSpline, CURVE_MAX_POINTS } from '@/engine/effects/adjust/curves';
import { levelsMap } from '@/engine/effects/adjust/levels';
import { hueRangeWeight, hslToRgb, rgbToHsl, isIdentityLut, buildLut } from '@/engine/effects/adjust/colour';
import { selectiveWeights, selectiveChannel } from '@/engine/effects/adjust/selective-colour';
import { blackWhiteGrey } from '@/engine/effects/adjust/black-white';
import { brightnessContrastCurve } from '@/engine/effects/adjust/brightness-contrast';
import { exposureMap } from '@/engine/effects/adjust/exposure';
import { whiteBalanceGains } from '@/engine/effects/adjust/temperature-tint';
import { posteriseValue } from '@/engine/effects/adjust/posterise';
import { shWeights } from '@/engine/effects/adjust/shadows-highlights';
import { parseCubeLut } from '@/engine/effects/lut';
import { autoFromHistogram, clipPoints, histogramFromPixels, histogramStats, type Histogram } from '@/engine/effects/analysis';
import { listEffects } from '@/engine/effects/registry';

describe('curves spline', () => {
  it('passes through every point, keeps the ends and is flat outside them', () => {
    const pts = cleanPoints([{ x: 30, y: 10 }, { x: 128, y: 150 }, { x: 220, y: 250 }]);
    const f = monotoneSpline(pts);
    for (const q of pts) expect(f(q.x)).toBeCloseTo(q.y, 9);
    expect(f(0)).toBe(10);
    expect(f(255)).toBe(250);
  });

  it('never overshoots between rising points (monotone)', () => {
    const f = monotoneSpline(cleanPoints([{ x: 0, y: 0 }, { x: 40, y: 200 }, { x: 60, y: 205 }, { x: 255, y: 255 }]));
    let prev = -1;
    for (let x = 0; x <= 255; x += 0.25) {
      const y = f(x);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(y).toBeLessThanOrEqual(255);
      prev = y;
    }
  });

  it('is flat between equal points and handles a falling curve', () => {
    const f = monotoneSpline(cleanPoints([{ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 255, y: 0 }]));
    for (let x = 0; x <= 100; x += 5) expect(f(x)).toBeCloseTo(100, 9);
    for (let x = 100; x < 255; x += 5) expect(f(x + 5)).toBeLessThanOrEqual(f(x) + 1e-9);
  });

  it('cleans points: sorts, clamps, dedupes and caps at 16', () => {
    expect(cleanPoints([{ x: 300, y: -5 }, { x: 10, y: 20 }, { x: 10, y: 30 }])).toEqual([{ x: 10, y: 30 }, { x: 255, y: 0 }]);
    expect(cleanPoints('junk')).toEqual([{ x: 0, y: 0 }, { x: 255, y: 255 }]);
    const many = Array.from({ length: 30 }, (_, i) => ({ x: i * 8, y: i * 8 }));
    const c = cleanPoints(many);
    expect(c.length).toBe(CURVE_MAX_POINTS);
    expect(c[c.length - 1].x).toBe(232);
  });
});

describe('levels', () => {
  it('maps black and white and bends the midtones with gamma', () => {
    expect(levelsMap(50 / 255, 50, 1, 200, 0, 255)).toBe(0);
    expect(levelsMap(200 / 255, 50, 1, 200, 0, 255)).toBe(1);
    expect(levelsMap(0.5, 0, 2, 255, 0, 255)).toBeCloseTo(Math.SQRT1_2, 9);
    expect(levelsMap(1, 0, 1, 255, 20, 200)).toBeCloseTo(200 / 255, 9);
  });

  it('survives white at or below black (treated as black + 1)', () => {
    expect(levelsMap(100 / 255, 100, 1, 99, 0, 255)).toBe(0);
    expect(levelsMap(101 / 255, 100, 1, 100, 0, 255)).toBe(1);
    expect(levelsMap(254 / 255, 255, 1, 255, 0, 255)).toBe(0);
    expect(levelsMap(1, 255, 1, 255, 0, 255)).toBe(1);
    for (const v of [0, 0.3, 1]) expect(Number.isFinite(levelsMap(v, 128, 0.1, 128, 255, 0))).toBe(true);
  });
});

describe('colour helpers', () => {
  it('six hue range weights always sum to 1 and peak at their centres', () => {
    for (let h = -360; h <= 720; h += 0.7) {
      let s = 0;
      for (let k = 0; k < 6; k++) s += hueRangeWeight(h, k);
      expect(s).toBeCloseTo(1, 9);
    }
    expect(hueRangeWeight(0, 0)).toBe(1);
    expect(hueRangeWeight(350, 0)).toBe(1);
    expect(hueRangeWeight(30, 0)).toBe(0.5);
    expect(hueRangeWeight(50, 0)).toBe(0);
  });

  it('HSL round trip', () => {
    const t = new Float64Array(3), o = new Float64Array(3);
    for (const [r, g, b] of [[1, 0, 0], [0.2, 0.7, 0.4], [0.9, 0.9, 0.1], [0.5, 0.5, 0.5], [0, 0, 0]]) {
      rgbToHsl(r, g, b, t);
      hslToRgb(t[0], t[1], t[2], o);
      expect(o[0]).toBeCloseTo(r, 9); expect(o[1]).toBeCloseTo(g, 9); expect(o[2]).toBeCloseTo(b, 9);
    }
  });

  it('identity LUT detection', () => {
    expect(isIdentityLut(buildLut((_c, v) => v))).toBe(true);
    expect(isIdentityLut(buildLut((c, v) => (c === 2 ? v * 0.99 : v)))).toBe(false);
  });

  it('tone curves keep their ends', () => {
    expect(brightnessContrastCurve(0, 150, 100, false)).toBe(0);
    expect(brightnessContrastCurve(1, -150, 100, false)).toBe(1);
    expect(brightnessContrastCurve(0.5, 0, 100, false)).toBeCloseTo(0.5, 9);
    expect(exposureMap(1, 0, 0, 1)).toBeCloseTo(1, 9);
    expect(exposureMap(0.5, 0, 0, 1)).toBeCloseTo(0.5, 6);
    const [r, g, b] = whiteBalanceGains(0, 0);
    expect(r).toBeCloseTo(1, 9); expect(g).toBeCloseTo(1, 9); expect(b).toBeCloseTo(1, 9);
    const w = whiteBalanceGains(80, -30);
    expect(0.2126 * w[0] + 0.7152 * w[1] + 0.0722 * w[2]).toBeCloseTo(1, 9);
    expect(posteriseValue(0.5, 2)).toBe(1);
    expect(posteriseValue(127 / 255, 2)).toBe(0);
    expect(posteriseValue(1, 4)).toBe(1);
    expect(shWeights(0, 1, 0.5, 0.5)).toEqual([1, 1]);
    expect(shWeights(0.5, 0.5, 0.5, 0.5)).toEqual([0, 0]);
  });

  it('black and white mixer: primaries, secondaries and greys', () => {
    const w = [0.4, 0.6, 0.4, 0.6, 0.2, 0.8];
    expect(blackWhiteGrey(1, 0, 0, w)).toBeCloseTo(0.4, 9);
    expect(blackWhiteGrey(1, 1, 0, w)).toBeCloseTo(0.6, 9);
    expect(blackWhiteGrey(1, 0, 1, w)).toBeCloseTo(0.8, 9);
    expect(blackWhiteGrey(0, 0, 1, w)).toBeCloseTo(0.2, 9);
    expect(blackWhiteGrey(0.3, 0.3, 0.3, w)).toBeCloseTo(0.3, 9);
  });
});

describe('selective colour masks', () => {
  const w = new Float64Array(9);
  it('picks exactly one primary and one secondary per pixel', () => {
    selectiveWeights(1, 0.4, 0.1, w);
    expect(w[0]).toBeCloseTo(0.6, 9); // reds: max - mid
    expect(w[1]).toBeCloseTo(0.3, 9); // yellows: mid - min (blue is smallest)
    expect([w[2], w[3], w[4], w[5]]).toEqual([0, 0, 0, 0]);
    selectiveWeights(0.1, 0.3, 0.9, w);
    expect(w[4]).toBeCloseTo(0.6, 9); // blues
    expect(w[3]).toBeCloseTo(0.2, 9); // cyans (red smallest)
  });

  it('whites, neutrals and blacks by tone', () => {
    selectiveWeights(1, 1, 1, w);
    expect([w[6], w[7], w[8]]).toEqual([1, 0, 0]);
    selectiveWeights(0.5, 0.5, 0.5, w);
    expect([w[6], w[7], w[8]]).toEqual([0, 1, 0]);
    selectiveWeights(0, 0, 0, w);
    expect([w[6], w[7], w[8]]).toEqual([0, 0, 1]);
    selectiveWeights(1, 0, 0, w);
    expect(w[7]).toBe(0);
  });

  it('relative leaves white alone, absolute does not', () => {
    expect(selectiveChannel(1, 0.5, 0, true)).toBe(1);
    expect(selectiveChannel(1, 0.5, 0, false)).toBe(0.5);
    expect(selectiveChannel(0.6, 0.5, 0, true)).toBeCloseTo(0.4, 9);
    expect(selectiveChannel(0.6, 0, 1, false)).toBe(0);
  });
});

describe('.cube parser', () => {
  const cube3 = (n: number, f: (r: number, g: number, b: number) => string, head = '') => {
    let t = `${head}LUT_3D_SIZE ${n}\n`;
    for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) t += `${f(r / (n - 1), g / (n - 1), b / (n - 1))}\n`;
    return t;
  };

  it('reads a 3D LUT with title, comments, odd whitespace and CRLF', () => {
    const text = cube3(2, (r, g, b) => `  ${r}\t${g}   ${b}  # row`, '# made by hand\r\nTITLE "My look"\r\n\r\n').replace(/\n/g, '\r\n');
    const a = parseCubeLut(text, '');
    expect(a.kind).toBe('lut');
    if (a.kind !== 'lut') return;
    expect(a.size).toBe(2);
    expect(a.name).toBe('My look');
    expect(Array.from(a.data.slice(0, 6))).toEqual([0, 0, 0, 1, 0, 0]);
    expect(Array.from(a.data.slice(-3))).toEqual([1, 1, 1]);
  });

  it('accepts sizes 2 to 65 and clamps output to 0..1', () => {
    const a = parseCubeLut(cube3(65, (r) => `${r * 2 - 0.5} 0 1.5`), 'big');
    expect(a.kind === 'lut' && a.size).toBe(65);
    if (a.kind !== 'lut') return;
    let lo = Infinity, hi = -Infinity;
    for (const v of a.data) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    expect(lo).toBe(0);
    expect(hi).toBe(1);
  });

  it('resamples a non-unit domain onto 0..1', () => {
    const a = parseCubeLut(cube3(3, (r, g, b) => `${r * 2} ${g * 2} ${b * 2}`, 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n'), 'd');
    if (a.kind !== 'lut') throw new Error('not a lut');
    // Grid input 0.5 sits a quarter of the way into the 0..2 domain; the table maps that position to 0.5.
    expect(a.data[1 * 3]).toBeCloseTo(0.5, 5);
  });

  it('expands a 1D LUT into a 3D cube of the same curves', () => {
    const text = 'LUT_1D_SIZE 3\n0 0 1\n0.25 0.5 0.5\n1 1 0\n';
    const a = parseCubeLut(text, 'one');
    if (a.kind !== 'lut') throw new Error('not a lut');
    expect(a.size).toBe(3);
    const at = (r: number, g: number, b: number) => Array.from(a.data.slice(((b * 3 + g) * 3 + r) * 3, ((b * 3 + g) * 3 + r) * 3 + 3));
    expect(at(1, 1, 1)).toEqual([0.25, 0.5, 0.5]);
    expect(at(2, 0, 2)).toEqual([1, 0, 0]);
  });

  it('gives readable errors for malformed input', () => {
    expect(() => parseCubeLut('', 'x')).toThrow(/empty/);
    expect(() => parseCubeLut('0 0 0\n1 1 1\n', 'x')).toThrow(/LUT_3D_SIZE/);
    expect(() => parseCubeLut('LUT_3D_SIZE 1\n0 0 0\n', 'x')).toThrow(/from 2 to 65/);
    expect(() => parseCubeLut('LUT_3D_SIZE 66\n', 'x')).toThrow(/from 2 to 65/);
    expect(() => parseCubeLut('LUT_3D_SIZE 2\n0 0 0\n', 'x')).toThrow(/needs 8 rows/);
    expect(() => parseCubeLut('LUT_3D_SIZE 2\n0 0\n', 'x')).toThrow(/line 2.*three numbers/);
    expect(() => parseCubeLut('LUT_3D_SIZE 2\n0 abc 0\n', 'x')).toThrow(/not a number/);
    expect(() => parseCubeLut('LUT_3D_SIZE two\n', 'x')).toThrow(/whole number/);
    expect(() => parseCubeLut('LUT_1D_SIZE 2\nLUT_3D_SIZE 2\n', 'x')).toThrow(/both/);
    expect(() => parseCubeLut('LUT_3D_SIZE 2\nDOMAIN_MIN 1 0 0\nDOMAIN_MAX 1 1 1\n', 'x')).toThrow(/DOMAIN_MAX/);
    expect(() => parseCubeLut('<html>\n', 'x')).toThrow(/not a keyword/);
  });
});

function synth(spread: (c: number) => [number, number], n = 10000): Histogram {
  const mk = (c: number) => {
    const b = new Uint32Array(256), [lo, hi] = spread(c);
    for (let i = 0; i < n; i++) b[Math.round(lo + ((hi - lo) * i) / (n - 1))]++;
    return b;
  };
  const r = mk(0), g = mk(1), b = mk(2), l = mk(3);
  return { r, g, b, l, count: n };
}

describe('auto corrections from histograms', () => {
  it('clip points ignore 0.1 percent outliers at each end', () => {
    const b = new Uint32Array(256);
    b[0] = 5; b[255] = 5; b[40] = 5000; b[200] = 4990;
    expect(clipPoints(b)).toEqual([40, 200]);
  });

  it('levels: per-channel stretch; nothing for a full picture', () => {
    const e = autoFromHistogram(synth((c) => [[30, 220], [10, 250], [50, 180], [20, 230]][c] as [number, number]), 'levels');
    expect(e.length).toBe(1);
    expect(e[0].params.redInBlack).toBe(30);
    expect(e[0].params.blueInWhite).toBe(180);
    expect(autoFromHistogram(synth(() => [0, 255]), 'levels')).toEqual([]);
    expect(autoFromHistogram({ ...synth(() => [0, 255]), count: 0 }, 'levels')).toEqual([]);
  });

  it('contrast uses luminance once for all channels', () => {
    const e = autoFromHistogram(synth((c) => (c === 3 ? [40, 200] : [0, 255])), 'contrast');
    expect(e[0].params.inBlack).toBe(40);
    expect(e[0].params.inWhite).toBe(200);
    expect(e[0].params.redInBlack).toBe(0);
  });

  it('colour balances the midtones with per-channel gamma', () => {
    const e = autoFromHistogram(synth((c) => [[0, 255], [0, 255], [0, 140], [0, 200]][c] as [number, number]), 'colour');
    expect(e.length).toBe(1);
    expect(e[0].params.blueInWhite).toBe(140);
    expect(autoFromHistogram(synth(() => [0, 255]), 'colour')).toEqual([]);
  });

  it('enhance adds levels, vibrance and a gentle curve', () => {
    expect(autoFromHistogram(synth(() => [40, 200]), 'enhance').map((x) => x.type)).toEqual(['levels', 'vibrance', 'curves']);
  });
});

describe('histogram counting', () => {
  it('weights by alpha and selection and reports stats', () => {
    const d = Uint8ClampedArray.from([10, 20, 30, 255, 10, 20, 30, 255, 200, 0, 0, 51, 0, 0, 0, 0]);
    const h = histogramFromPixels(d, 4, 1, null);
    expect(h.count).toBe(2);
    expect(h.r[10]).toBe(2);
    expect(h.r[200]).toBe(0);
    const hs = histogramFromPixels(d, 4, 1, { w: 4, h: 1, data: Uint8Array.from([255, 0, 0, 0]) });
    expect(hs.r[10]).toBe(1);
    const s = histogramStats(Uint32Array.from({ length: 256 }, (_, i) => (i === 10 || i === 30 ? 5 : 0)));
    expect(s.mean).toBe(20);
    expect(s.median).toBe(10);
    expect(s.stdDev).toBe(10);
  });
});

describe('definitions', () => {
  it('every adjustment has British sentence-case labels and a why on every param', () => {
    const adjusts = listEffects().filter((d) => d.kind === 'adjust');
    expect(adjusts.length).toBeGreaterThanOrEqual(24);
    for (const d of adjusts) {
      expect(d.name[0]).toBe(d.name[0].toUpperCase());
      expect(d.name.slice(1)).toBe(d.name.slice(1).toLowerCase());
      expect(`${d.name} ${d.summary}`).not.toMatch(/\bcolor|gray|posterize|colorize|—/i);
      for (const p of d.params) {
        expect(p.why.length, `${d.type}.${p.key}`).toBeGreaterThan(15);
        expect(`${p.label} ${p.why}`, `${d.type}.${p.key}`).not.toMatch(/\bcolor|gray|posterize|colorize|—/i);
      }
      expect(typeof d.describe(Object.fromEntries(d.params.map((p) => [p.key, p.default])))).toBe('string');
    }
  });
});
