// Add watermark: text, size, opacity, colour, rotation, single or tiled. Single makes an
// editable text layer in the centre; tiled makes a pattern fill layer built from the text.
// Closes only via X, Cancel or Add (house rule).
import { useState } from 'preact/hooks';
import { commands as cmds, createFillNode, createTextNode, measureText, newId, type Asset, type RGBA } from '@/engine';
import { cssOf, hexToRgba, rgbaToHex } from '@/app/colour';
import { setActiveNode } from '@/app/docs';
import { activeTab, closeModal, toast } from '@/app/state';
import { errorText } from '@/app/util';
import { Button, NumberField, Segmented } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { tip } from '../primitives/Tooltip';

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** One tile of the repeated watermark: the text with room around it. */
export function watermarkTile(text: string, size: number, colour: RGBA, gap: number): ImageData {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = `600 ${size}px ${FONT}`;
  g.font = font;
  const tw = Math.ceil(g.measureText(text).width);
  c.width = Math.max(8, tw + gap);
  c.height = Math.max(8, Math.ceil(size * 1.3) + gap);
  g.font = font;
  g.fillStyle = cssOf(colour);
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillText(text, c.width / 2, c.height / 2);
  return g.getImageData(0, 0, c.width, c.height);
}

export function WatermarkSheet({ top }: { top: boolean }) {
  const tab = activeTab.value;
  const [text, setText] = useState(`© ${new Date().getFullYear()}`);
  const [size, setSize] = useState(() => Math.max(12, Math.round(Math.min(tab?.doc.width ?? 800, tab?.doc.height ?? 600) / 12)));
  const [opacity, setOpacity] = useState(40);
  const [colour, setColour] = useState<RGBA>([255, 255, 255, 255]);
  const [angle, setAngle] = useState(-30);
  const [layout, setLayout] = useState<'single' | 'tiled'>('single');
  const [gap, setGap] = useState(80);
  const close = () => closeModal('watermark');

  const add = () => {
    if (!tab) return;
    const doc = tab.doc;
    const t = text.trim();
    if (!t) { toast('Type the watermark text first'); return; }
    try {
      if (layout === 'single') {
        const r = (angle * Math.PI) / 180;
        const m: [number, number, number, number] = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)];
        const n = createTextNode('Watermark', { text: t, size, color: colour, weight: 600, font: FONT, align: 'center', matrix: m, opacity: opacity / 100 });
        const b = measureText(n);
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        n.x = doc.width / 2 - (m[0] * cx + m[2] * cy);
        n.y = doc.height / 2 - (m[1] * cx + m[3] * cy);
        doc.history.push(cmds.addNode(doc, n, null, doc.root.children.length));
        setActiveNode(tab, n.id);
      } else {
        const asset: Asset = { id: newId(), kind: 'pattern', name: `Watermark: ${t}`, image: watermarkTile(t, size, colour, gap) };
        const n = createFillNode('Watermark', { kind: 'pattern', asset: asset.id, scale: 1, angle });
        n.opacity = opacity / 100;
        doc.history.push(cmds.batch('Add watermark', [cmds.putAsset(doc, asset), cmds.addNode(doc, n, null, doc.root.children.length)]));
        setActiveNode(tab, n.id);
      }
      close();
    } catch (e) { toast(errorText(e), 'error'); }
  };

  return (
    <Modal
      title="Add watermark" onCancel={close} top={top} width={460} testid="watermark-sheet" placement="center"
      footer={<><span class="spacer" /><Button onClick={close}>Cancel</Button><Button variant="primary" onClick={add} data-testid="watermark-add">Add watermark</Button></>}
    >
      <p class="muted">The watermark is a layer of its own, on top. Edit, move or delete it like any other layer.</p>
      <div class="form-grid">
        <label class="fg-label" for="wm-text">Text</label>
        <input id="wm-text" class="field" value={text} data-testid="watermark-text" onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <span class="fg-label" {...tip('Layout', 'Single puts one mark in the middle; tiled repeats it across the whole picture, harder to crop out')}>Layout</span>
        <Segmented<'single' | 'tiled'> label="Layout" value={layout} onChange={setLayout} testid="watermark-layout"
          options={[{ value: 'single', label: 'Single' }, { value: 'tiled', label: 'Tiled' }]} />
        <span class="fg-label">Size</span>
        <NumberField label="Text size" value={size} min={6} max={2000} unit="px" onChange={setSize} />
        <span class="fg-label" {...tip('Opacity', 'Low opacity keeps the picture readable through the mark')}>Opacity</span>
        <NumberField label="Watermark opacity" value={opacity} min={1} max={100} unit="%" onChange={setOpacity} />
        <span class="fg-label">Colour</span>
        <label class="chip-colour" {...tip('Watermark colour', 'White reads on dark pictures, black on light ones')}>
          <span style={{ background: cssOf(colour) }} />
          <input type="color" class="sr-only" aria-label="Watermark colour" value={rgbaToHex(colour).slice(0, 7)} onInput={(e) => setColour(hexToRgba((e.currentTarget as HTMLInputElement).value) ?? colour)} />
        </label>
        <span class="fg-label" {...tip('Rotation', 'A diagonal mark is harder to remove by cropping or cloning')}>Rotation</span>
        <NumberField label="Rotation" value={angle} min={-180} max={180} unit="°" onChange={setAngle} />
        {layout === 'tiled' && (
          <>
            <span class="fg-label" {...tip('Spacing', 'Empty space between the repeated marks')}>Spacing</span>
            <NumberField label="Spacing" value={gap} min={0} max={2000} unit="px" onChange={setGap} />
          </>
        )}
      </div>
    </Modal>
  );
}
