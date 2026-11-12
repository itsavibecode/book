// Select > Colour range. Pick colours with the eyedropper on the canvas or on the small image
// preview (Shift-click adds a sample, Alt-click removes one), or choose a fixed range (reds ...
// shadows). Fuzziness widens the soft edge of the match. The result shows as a greyscale mask
// beside the image and on the canvas as ants, a black or white matte or a red overlay.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { colorRange, samplePixel, type ColorRangeOptions, type Point, type RGBA } from '@/engine';
import { applyMaskAsSelection } from '@/app/selectionOps';
import type { SelectMode } from '@/tools/options';
import type { CanvasMode, Matte } from '@/app/selectionState';
import type { DocTab } from '@/app/state';
import { cssOf } from '@/app/colour';
import { Button, Segmented, Select, Toggle } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { tip } from '../primitives/Tooltip';
import { closeSel, drawMaskInto, EnterApplies, PreviewStatus, SliderRow, useCanvasMode, useMaskPreview } from './common';

type Range = ColorRangeOptions['range'];
type Pick = 'set' | 'add' | 'remove';

const RANGES: Array<[Range, string]> = [
  ['sampled', 'Sampled colours'], ['reds', 'Reds'], ['yellows', 'Yellows'], ['greens', 'Greens'], ['cyans', 'Cyans'],
  ['blues', 'Blues'], ['magentas', 'Magentas'], ['highlights', 'Highlights'], ['midtones', 'Midtones'], ['shadows', 'Shadows'],
];

const PREVIEW_W = 168;

function near(a: RGBA, b: RGBA): boolean {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 30;
}

export function ColourRangeDialog({ tab, top }: { tab: DocTab; top: boolean }) {
  const doc = tab.doc;
  const [range, setRange] = useState<Range>('sampled');
  const [samples, setSamples] = useState<RGBA[]>([]);
  const [fuzz, setFuzz] = useState(40);
  const [invert, setInvert] = useState(false);
  const [within, setWithin] = useState(!!doc.selection);
  const [matte, setMatte] = useState<Matte>('ants');
  const [result, setResult] = useState<SelectMode>('replace');
  const [pick, setPick] = useState<Pick>('set');
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const imgRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  const ph = Math.max(24, Math.round((PREVIEW_W * doc.height) / Math.max(1, doc.width)));

  const sampleAt = (p: Point, shift: boolean, alt: boolean) => {
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) return;
    let c: RGBA | null = null;
    try { c = samplePixel(tab.compositor, doc, { x, y }); } catch { c = null; }
    if (!c) return;
    const how: Pick = shift ? 'add' : alt ? 'remove' : pickRef.current;
    const col = c;
    setRange('sampled');
    setSamples((list) => how === 'set' ? [col] : how === 'add' ? [...list, col].slice(-16) : list.filter((s) => !near(s, col)));
  };

  // The canvas becomes an eyedropper while the dialog is open.
  const mode = useMemo<CanvasMode>(() => ({
    id: 'colourRangePick', cursor: 'crosshair',
    onDown(_ctx, p) { if (p.button === 0) sampleAt(p.doc, p.shift, p.alt); },
    onMove() {}, onUp() {},
  }), []);
  useCanvasMode(mode);

  useEffect(() => {
    try { tab.compositor.composite(doc); } catch { /* preview shows whatever is there */ }
    const c = imgRef.current;
    const g = c?.getContext('2d');
    if (c && g) { try { g.drawImage(tab.compositor.canvas as CanvasImageSource, 0, 0, c.width, c.height); } catch { /* not ready */ } }
  }, []);

  const state = useMaskPreview(tab, () => {
    if (range === 'sampled' && samples.length === 0) return null;
    return colorRange(tab.compositor, doc, { range, samples, fuzziness: fuzz, invert, within: within && doc.selection ? doc.selection.mask : null });
  }, [range, samples, fuzz, invert, within], matte);

  useEffect(() => {
    const c = maskRef.current;
    if (!c) return;
    if (state.mask) drawMaskInto(c, state.mask);
    else if (state.status !== 'busy') { const g = c.getContext('2d'); if (g) { g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); } }
  }, [state]);

  const fromPreview = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLCanvasElement;
    const r = el.getBoundingClientRect();
    sampleAt({ x: ((e.clientX - r.left) / r.width) * doc.width, y: ((e.clientY - r.top) / r.height) * doc.height }, e.shiftKey, e.altKey);
  };

  const apply = () => {
    if (state.status !== 'ready') return;
    if (applyMaskAsSelection(tab, state.mask, doc.selection ? result : 'replace', 'This colour range')) closeSel();
  };

  return (
    <Modal
      title="Colour range" onCancel={closeSel} top={top} testid="colour-range" width={420} placement="side"
      footer={<>
        <Button onClick={closeSel}>Cancel</Button>
        <Button variant="primary" onClick={apply} disabled={state.status !== 'ready' || state.empty} data-testid="colour-range-ok">Select</Button>
      </>}
    >
      <EnterApplies apply={apply}>
        <div class="sel-grid">
          <span class="fg-label">Select</span>
          <Select<Range> label="Colours to select" value={range} onChange={setRange} options={RANGES} width={170} testid="colour-range-select"
            why="Sampled colours uses the colours you click; the others pick a fixed hue or brightness range" />
          {range === 'sampled' && (
            <>
              <span class="fg-label">Eyedropper</span>
              <span class="sel-row">
                <Segmented<Pick> label="Eyedropper" value={pick} onChange={setPick} options={[
                  { value: 'set', label: 'Pick a colour', icon: 'eyedropper', why: 'Click the picture to start again from one colour' },
                  { value: 'add', label: 'Add a colour', icon: 'eyedropperPlus', why: 'Each click adds a colour. Shift-click does this too' },
                  { value: 'remove', label: 'Remove a colour', icon: 'eyedropperMinus', why: 'Click a colour to drop it. Alt-click does this too' },
                ]} />
                <span class="cr-samples" aria-label={`${samples.length} sampled colours`}>
                  {samples.map((s, i) => <span key={i} class="cr-sample" style={{ background: cssOf(s) }} />)}
                </span>
              </span>
            </>
          )}
          <SliderRow label="Fuzziness" why="How far a colour can be from the samples and still be partly selected" value={fuzz} min={0} max={200} onChange={setFuzz} testid="colour-range-fuzz" />
        </div>
        <div class="cr-previews">
          <div class="cr-pane">
            <canvas ref={imgRef} width={PREVIEW_W} height={ph} onPointerDown={fromPreview} aria-label="Picture: click to pick a colour" role="img" data-testid="colour-range-image" />
            <span>Picture</span>
          </div>
          <div class="cr-pane">
            <canvas ref={maskRef} width={PREVIEW_W} height={ph} onPointerDown={fromPreview} aria-label="Selection preview: white is selected" role="img" />
            <span>Selection (white is selected)</span>
          </div>
        </div>
        <div class="sel-row" style={{ marginBottom: '8px' }}>
          <Toggle label="Invert" checked={invert} onChange={setInvert} why="Selects everything except the matching colours" />
          {doc.selection && <Toggle label="Within current selection" checked={within} onChange={setWithin} why="Only looks for the colours inside what is already selected" />}
        </div>
        <div class="sel-row" style={{ marginBottom: '8px' }}>
          <span class="fg-label" {...tip('Result', doc.selection ? 'How the colours you pick combine with the current selection' : 'Make a selection first to add to it, subtract from it or intersect with it')}>Result</span>
          <Segmented<SelectMode> label="Combine the result with the current selection" value={doc.selection ? result : 'replace'} onChange={setResult} disabled={!doc.selection} testid="colour-range-result" options={[
            { value: 'replace', label: 'New', why: 'Replaces the current selection' },
            { value: 'add', label: 'Add to', why: 'Adds the colours to the current selection' },
            { value: 'subtract', label: 'Subtract from', why: 'Removes the colours from the current selection' },
            { value: 'intersect', label: 'Intersect with', why: 'Keeps only what is in both' },
          ]} />
        </div>
        <div class="sel-row">
          <span class="fg-label">Show on canvas</span>
          <Select<Matte> label="Canvas preview" value={matte} onChange={setMatte} width={150} why="How the picture shows the result while you adjust it" options={[
            ['ants', 'Marching ants'], ['black', 'Black matte'], ['white', 'White matte'], ['overlay', 'Red overlay'],
          ]} />
        </div>
        <PreviewStatus state={state} idle="Click the picture or the small preview to pick a colour, or choose a range above." />
        <p class="muted" style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>Shift-click adds a colour, Alt-click removes one.</p>
      </EnterApplies>
    </Modal>
  );
}
