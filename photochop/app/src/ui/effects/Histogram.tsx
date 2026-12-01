// Histogram block for the Inspector: the document composite or the active layer after its
// effects, inside the selection when there is one. Recomputed a moment after edits settle, never
// during a drag or a stroke.
import { useEffect, useRef, useState } from 'preact/hooks';
import { histogram, type NodeId } from '@/engine';
import { docVersion, gestureActive, type DocTab } from '@/app/state';
import { safeLocalGet, safeLocalSet } from '@/app/util';
import { Icon } from '../icons';
import { Segmented, Select } from '../primitives/controls';
import { tip } from '../primitives/Tooltip';

type Channel = 'l' | 'rgb' | 'r' | 'g' | 'b';
type Hist = { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array; count: number };

export interface HistStats { mean: number; median: number; sd: number; count: number }

export function statsOf(h: Uint32Array, count: number): HistStats {
  if (!count) return { mean: 0, median: 0, sd: 0, count: 0 };
  let sum = 0, sq = 0;
  for (let i = 0; i < 256; i++) { sum += i * h[i]; sq += i * i * h[i]; }
  const mean = sum / count;
  let acc = 0, median = 0;
  for (let i = 0; i < 256; i++) { acc += h[i]; if (acc * 2 >= count) { median = i; break; } }
  return { mean, median, sd: Math.sqrt(Math.max(0, sq / count - mean * mean)), count };
}

const COLOURS: Record<Exclude<Channel, 'rgb'>, string> = { l: '', r: 'rgba(229, 72, 77, 0.85)', g: 'rgba(53, 194, 111, 0.85)', b: 'rgba(76, 141, 255, 0.9)' };

function draw(c: HTMLCanvasElement, h: Hist, ch: Channel): void {
  const g = c.getContext('2d');
  if (!g) return;
  const W = c.width, H = c.height;
  g.clearRect(0, 0, W, H);
  const lists = ch === 'rgb' ? (['r', 'g', 'b'] as const) : [ch];
  // Scale to the tallest bin, ignoring the two end bins so clipped blacks and whites do not flatten the rest.
  let max = 1;
  for (const k of lists) for (let i = 1; i < 255; i++) max = Math.max(max, h[k][i]);
  const fg = getComputedStyle(c).getPropertyValue('--muted').trim() || '#9b9ba6';
  g.globalCompositeOperation = ch === 'rgb' ? 'lighter' : 'source-over';
  for (const k of lists) {
    g.fillStyle = k === 'l' ? fg : COLOURS[k];
    const bins = h[k];
    const bw = W / 256;
    for (let i = 0; i < 256; i++) {
      const v = Math.min(1, bins[i] / max);
      if (v <= 0) continue;
      const bh = Math.max(1, Math.round(v * H));
      g.fillRect(Math.floor(i * bw), H - bh, Math.ceil(bw), bh);
    }
  }
  g.globalCompositeOperation = 'source-over';
}

const OPEN_KEY = 'photochop-histogram-open';

export function HistogramBlock({ tab, nodeId }: { tab: DocTab; nodeId: NodeId | null }) {
  const [open, setOpen] = useState(() => safeLocalGet(OPEN_KEY) === '1');
  const [source, setSource] = useState<'document' | 'layer'>('document');
  const [ch, setCh] = useState<Channel>('l');
  const [hist, setHist] = useState<Hist | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ver = docVersion.value;
  const node = nodeId ? tab.doc.getNode(nodeId) : undefined;
  const layerOk = !!node && node.type !== 'adjustment';
  const src = source === 'layer' && layerOk ? nodeId! : undefined;

  useEffect(() => {
    if (!open) return;
    setBusy(true);
    let alive = true;
    const tick = () => {
      if (!alive) return;
      if (gestureActive.peek()) { t = setTimeout(tick, 250); return; }
      try { setHist(histogram(tab.compositor, tab.doc, src)); setError(false); } catch { setError(true); }
      setBusy(false);
    };
    let t = setTimeout(tick, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [open, ver, src, tab]);

  useEffect(() => { if (open && hist && canvas.current) draw(canvas.current, hist, ch); }, [hist, ch, open]);

  const toggle = () => { const v = !open; setOpen(v); safeLocalSet(OPEN_KEY, v ? '1' : '0'); };
  const s = hist ? statsOf(ch === 'rgb' ? hist.l : hist[ch], hist.count) : null;
  return (
    <section class="fx-hist" aria-label="Histogram" data-testid="histogram">
      <button type="button" class="fx-group-head fx-hist-head" aria-expanded={open} onClick={toggle} data-testid="histogram-toggle">
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={16} />
        <span>Histogram</span>
        {open && tab.doc.selection && <span class="caption">inside the selection</span>}
      </button>
      {open && (
        <div class="fx-hist-body">
          <div class="fx-hist-ctl">
            <Segmented<'document' | 'layer'> label="Histogram of" value={layerOk ? source : 'document'} onChange={setSource} disabled={!layerOk}
              options={[{ value: 'document', label: 'Document', why: 'Everything you see, all layers and effects together' }, { value: 'layer', label: 'Layer', why: 'The active layer alone, after its own effects' }]} />
            <Select<Channel> label="Channel" value={ch} width={120} onChange={setCh} testid="histogram-channel"
              options={[['l', 'Luminosity'], ['rgb', 'Colours'], ['r', 'Red'], ['g', 'Green'], ['b', 'Blue']]} />
          </div>
          <div class="fx-hist-plot" aria-busy={busy}>
            <canvas ref={canvas} width={256} height={96} role="img" aria-label={`Histogram, ${ch === 'l' ? 'luminosity' : ch === 'rgb' ? 'red, green and blue' : ch === 'r' ? 'red' : ch === 'g' ? 'green' : 'blue'}`} />
            {!hist && !error && <span class="fx-hist-msg">Counting...</span>}
            {error && <span class="fx-hist-msg">The histogram could not be read. Try again after the next edit.</span>}
            {hist && hist.count === 0 && <span class="fx-hist-msg">No visible pixels {tab.doc.selection ? 'inside the selection' : 'here'}.</span>}
          </div>
          {s && (
            <dl class="fx-hist-stats tabular" data-testid="histogram-stats" data-mean={s.mean.toFixed(3)}>
              <div {...tip('Mean', 'Average brightness, 0 to 255')}><dt>Mean</dt><dd>{s.mean.toFixed(1)}</dd></div>
              <div {...tip('Median', 'Half the pixels are darker than this')}><dt>Median</dt><dd>{s.median}</dd></div>
              <div {...tip('Standard deviation', 'How spread out the values are; higher means more contrast')}><dt>Std dev</dt><dd>{s.sd.toFixed(1)}</dd></div>
              <div {...tip('Pixels', 'How many pixels were counted')}><dt>Pixels</dt><dd>{s.count.toLocaleString('en-GB')}</dd></div>
            </dl>
          )}
        </div>
      )}
    </section>
  );
}
