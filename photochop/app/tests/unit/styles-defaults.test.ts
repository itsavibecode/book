// Built-in gradient presets and patterns (src/engine/effects/defaults.ts).
import { describe, expect, it } from 'vitest';
import { builtinPatterns, defaultGradients } from '@/engine/effects/defaults';

const sentenceCase = (s: string) => s[0] === s[0].toUpperCase() && s.slice(1) === s.slice(1).toLowerCase();

describe('default gradients', () => {
  it('about sixteen named, valid, fresh presets', () => {
    const a = defaultGradients(), b = defaultGradients();
    expect(a.length).toBeGreaterThanOrEqual(14);
    expect(new Set(a.map((g) => g.name)).size).toBe(a.length);
    for (const { name, gradient } of a) {
      expect(sentenceCase(name), name).toBe(true);
      expect(name).not.toMatch(/color|center/i);
      expect(gradient.stops.length).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < gradient.stops.length; i++) {
        const s = gradient.stops[i];
        expect(s.pos).toBeGreaterThanOrEqual(0);
        expect(s.pos).toBeLessThanOrEqual(1);
        if (i > 0) expect(s.pos).toBeGreaterThanOrEqual(gradient.stops[i - 1].pos);
        expect(s.color).toHaveLength(4);
      }
    }
    for (const n of ['Black to white', 'Black to transparent', 'White to transparent', 'Rainbow', 'Sunset', 'Steel']) expect(a.some((g) => g.name === n), n).toBe(true);
    a[0].gradient.stops[0].color[0] = 99;
    expect(b[0].gradient.stops[0].color[0]).toBe(0);
    expect(defaultGradients()[0].gradient.stops[0].color[0]).toBe(0);
  });
});

describe('built-in patterns', () => {
  it('ten small deterministic patterns with real content', () => {
    const a = builtinPatterns(), b = builtinPatterns();
    expect(a.map((p) => p.name)).toEqual(['Dots', 'Stripes', 'Diagonal stripes', 'Checks', 'Grid', 'Cross-hatch', 'Noise grain', 'Paper', 'Canvas weave', 'Bricks']);
    for (let i = 0; i < a.length; i++) {
      const { name, image } = a[i];
      expect(sentenceCase(name.replace('-', ' ')), name).toBe(true);
      expect(image.width).toBeGreaterThanOrEqual(8);
      expect(image.width).toBeLessThanOrEqual(64);
      expect(image.data.length).toBe(image.width * image.height * 4);
      expect(Array.from(image.data)).toEqual(Array.from(b[i].image.data));
      const values = new Set<number>();
      for (let k = 0; k < image.data.length; k += 4) values.add(image.data[k] * 65536 + image.data[k + 1] * 256 + image.data[k + 3]);
      expect(values.size, `${name} has more than one colour`).toBeGreaterThan(1);
    }
  });

  it('periodic patterns tile seamlessly (each row and column continues across the edge)', () => {
    for (const { name, image } of builtinPatterns()) {
      if (name === 'Noise grain' || name === 'Paper' || name === 'Canvas weave' || name === 'Bricks') continue;
      const { width: w, height: h, data } = image;
      const a = (x: number, y: number) => data[(((y + h) % h) * w + ((x + w) % w)) * 4 + 3];
      // The jump across the tile edge is no bigger than the largest jump inside the tile.
      let inner = 0, edge = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const dx = Math.abs(a(x + 1, y) - a(x, y)), dy = Math.abs(a(x, y + 1) - a(x, y));
        if (x === w - 1 || y === h - 1) edge = Math.max(edge, x === w - 1 ? dx : 0, y === h - 1 ? dy : 0);
        else inner = Math.max(inner, dx, dy);
      }
      expect(edge, name).toBeLessThanOrEqual(inner);
    }
  });
});
