// Helpers the custom editors share: the picture an effect works on (for histograms and
// eyedroppers), a one-shot canvas eyedropper, a histogram canvas and channel tabs.
import { useEffect, useState } from 'preact/hooks';
import type { AnyNode, EffectValue, NodeId, Point, RGBA } from '@/engine';
import { histogramFromPixels } from '@/engine/effects/analysis';
import { repaint } from '@/app/guides';
import { canvasMode, type CanvasMode } from '@/app/selectionState';
import { docVersion, gestureActive, toast, type DocTab } from '@/app/state';
import { Segmented } from '../../primitives/controls';

export type Hist = ReturnType<typeof histogramFromPixels>;

/**
 * The picture an effect on this node starts from, at document size: the layer's own pixels for
 * an ordinary layer, or for an adjustment layer the composite with every effect skipped. Effects
 * earlier in the same stack are not included (a known limit, see the notes).
 */
export function inputImage(tab: DocTab, node: AnyNode): ImageData | null {
  const c = tab.compositor;
  try {
    if (node.type !== 'adjustment') return c.renderNode(tab.doc, node.id);
    c.setCompare('noEffects');
    c.composite(tab.doc);
    return c.readImageData();
  } catch {
    return null;
  } finally {
    if (node.type === 'adjustment') {
      try { c.setCompare('off'); c.composite(tab.doc); } catch { /* next repaint fixes it */ }
      repaint.value++;
    }
  }
}

/**
 * The effect's params as the document holds them right now. Keyboard repeats can arrive faster
 * than the panel re-renders, so key handlers read from here rather than from their props.
 */
export function liveParams(tab: DocTab, nodeId: NodeId, effectId: string): Record<string, EffectValue> | null {
  const n = tab.doc.getNode(nodeId);
  if (!n) return null;
  const e = n.type === 'adjustment' && n.effect.id === effectId ? n.effect : n.effects.find((x) => x.id === effectId);
  return e ? e.params : null;
}

/** One pixel of an input picture, or null outside it or where it is fully transparent. */
export function pixelAt(img: ImageData | null, p: Point): RGBA | null {
  if (!img) return null;
  const x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return null;
  const i = (y * img.width + x) * 4, d = img.data;
  return d[i + 3] === 0 ? null : [d[i], d[i + 1], d[i + 2], d[i + 3]];
}

/** Histogram of the effect's input, recounted a moment after edits to other layers settle. */
export function useInputHistogram(tab: DocTab, nodeId: NodeId): Hist | null {
  const [h, setH] = useState<Hist | null>(null);
  const ver = docVersion.value;
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (!alive) return;
      if (gestureActive.peek()) { t = setTimeout(tick, 250); return; }
      const n = tab.doc.getNode(nodeId);
      const img = n ? inputImage(tab, n) : null;
      if (alive) setH(img ? histogramFromPixels(img.data, img.width, img.height, null) : null);
    };
    // First count soon; later ones wait for edits to settle (the input rarely changes while an
    // editor is open, and an adjustment layer's input costs two composites).
    t = setTimeout(tick, h ? 600 : 60);
    return () => { alive = false; clearTimeout(t); };
  }, [tab, nodeId, ver]);
  return h;
}

/**
 * SVG path of one histogram channel filling a 256 x `h` box (x = value, bottom = 0), scaled to the
 * tallest bin apart from the two end bins so clipped blacks and whites do not flatten the rest.
 */
export function histPath(hist: Hist | null, channel: 'l' | 'r' | 'g' | 'b', h: number): string {
  if (!hist || hist.count === 0) return '';
  const bins = hist[channel];
  let max = 1;
  for (let i = 1; i < 255; i++) max = Math.max(max, bins[i]);
  let d = `M0 ${h}`;
  for (let i = 0; i < 256; i++) d += `L${i} ${(h - Math.min(1, bins[i] / max) * h).toFixed(1)}L${i + 1} ${(h - Math.min(1, bins[i] / max) * h).toFixed(1)}`;
  return `${d}L256 ${h}Z`;
}

let armed: CanvasMode | null = null;

/**
 * Turns the canvas into a one-shot eyedropper: the next click on the picture calls onPick with
 * the document point, then the canvas goes back to the current tool. Escape or a second call
 * with null cancels it. Returns whether the picker is now armed.
 */
export function armEyedropper(id: string, onPick: ((p: Point) => void) | null, hint: string): boolean {
  if (armed && canvasMode.peek() === armed) canvasMode.value = null;
  const was = armed?.id;
  armed = null;
  if (!onPick || was === id) return false;
  const mode: CanvasMode = {
    id, cursor: 'crosshair',
    onDown(_ctx, p) {
      if (p.button !== 0) return;
      if (canvasMode.peek() === mode) canvasMode.value = null;
      armed = null;
      onPick(p.doc);
    },
    onMove() {}, onUp() {},
    onKey(_ctx, e) {
      if (e.key !== 'Escape') return false;
      if (canvasMode.peek() === mode) canvasMode.value = null;
      armed = null;
      return true;
    },
  };
  armed = mode;
  canvasMode.value = mode;
  toast(hint);
  return true;
}

/** Id of the eyedropper armed right now ('' when none), for the pressed state of its button. */
export function armedId(): string {
  const m = canvasMode.value;
  return m && m === armed ? m.id : '';
}

/** Cancels an eyedropper this editor armed when it unmounts. */
export function useDisarmOnUnmount(prefix: string): void {
  useEffect(() => () => { if (armed && armed.id.startsWith(prefix)) armEyedropper('', null, ''); }, []);
}

export type Channel4 = 'master' | 'red' | 'green' | 'blue';

export const CHANNEL_TABS: Array<{ value: Channel4; label: string; why: string }> = [
  { value: 'master', label: 'RGB', why: 'All three channels together: changes brightness and contrast' },
  { value: 'red', label: 'Red', why: 'Only the red channel: up adds red, down adds cyan' },
  { value: 'green', label: 'Green', why: 'Only the green channel: up adds green, down adds magenta' },
  { value: 'blue', label: 'Blue', why: 'Only the blue channel: up adds blue, down adds yellow' },
];

export function ChannelTabs({ value, onChange, testid }: { value: Channel4; onChange(c: Channel4): void; testid?: string }) {
  return <Segmented<Channel4> label="Channel" value={value} options={CHANNEL_TABS} onChange={onChange} testid={testid} />;
}

/** Histogram channel that matches an editor channel (luminosity for the composite). */
export function histChannel(c: Channel4): 'l' | 'r' | 'g' | 'b' {
  return c === 'master' ? 'l' : c === 'red' ? 'r' : c === 'green' ? 'g' : 'b';
}

/** The value an eyedropper sample has in a channel (Rec. 709 luminance for the composite). */
export function channelValue(c: RGBA, ch: Channel4): number {
  if (ch === 'red') return c[0];
  if (ch === 'green') return c[1];
  if (ch === 'blue') return c[2];
  return Math.round(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]);
}
