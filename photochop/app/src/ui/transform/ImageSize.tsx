// Image > Image size: resample the whole document (every layer, mask and the selection; text and
// shapes scale and stay editable). Width and height in pixels, percent, inches or centimetres,
// linked by default; resolution is metadata for print sizes; the resample method says why.
import { useState } from 'preact/hooks';
import type { Interpolation } from '@/engine';
import { applyImageSize } from '@/app/imageOps';
import { closeModal, type DocTab } from '@/app/state';
import { Button, IconButton, NumberField, Select } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { tip } from '../primitives/Tooltip';
import { EnterApplies } from '../select/common';

type SizeUnit = 'px' | 'percent' | 'in' | 'cm';
const UNITS: Array<[SizeUnit, string]> = [['px', 'Pixels'], ['percent', 'Percent'], ['in', 'Inches'], ['cm', 'Centimetres']];
const METHODS: Array<[Interpolation, string, string]> = [
  ['bicubic', 'Bicubic', 'Smoothest gradients and sharpest detail; best for photos.'],
  ['bilinear', 'Bilinear', 'A little softer than bicubic; fine for most enlargements.'],
  ['nearest', 'Nearest neighbour', 'Copies whole pixels, keeping hard edges; for pixel art and screenshots.'],
];

export function ImageSizeDialog({ tab, top }: { tab: DocTab; top: boolean }) {
  const doc = tab.doc;
  const [w, setW] = useState(doc.width);
  const [h, setH] = useState(doc.height);
  const [unit, setUnit] = useState<SizeUnit>('px');
  const [link, setLink] = useState(true);
  const [dpi, setDpi] = useState(doc.dpi || 72);
  const [method, setMethod] = useState<Interpolation>('bicubic');
  const close = () => closeModal('tx');

  const toUnit = (px: number, axis: 'w' | 'h') => unit === 'px' ? px : unit === 'percent' ? (px / (axis === 'w' ? doc.width : doc.height)) * 100 : unit === 'in' ? px / dpi : (px / dpi) * 2.54;
  const fromUnit = (v: number, axis: 'w' | 'h') => unit === 'px' ? v : unit === 'percent' ? (v / 100) * (axis === 'w' ? doc.width : doc.height) : unit === 'in' ? v * dpi : (v / 2.54) * dpi;
  const setWidth = (v: number) => { const px = Math.max(1, Math.round(fromUnit(v, 'w'))); setW(px); if (link) setH(Math.max(1, Math.round((px * doc.height) / doc.width))); };
  const setHeight = (v: number) => { const px = Math.max(1, Math.round(fromUnit(v, 'h'))); setH(px); if (link) setW(Math.max(1, Math.round((px * doc.width) / doc.height))); };
  const dec = unit === 'px' ? 0 : 2;
  const mp = (w * h) / 1e6;
  const apply = () => { close(); applyImageSize(w, h, method, dpi); };
  const why = METHODS.find((m) => m[0] === method)![2];

  return (
    <Modal title="Image size" onCancel={close} top={top} testid="image-size" width={440} placement="center"
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" onClick={apply} data-testid="image-size-apply">Resize</Button></>}>
      <EnterApplies apply={apply}>
        <div class="tx-form">
          <span class="fg-label">Units</span>
          <Select<SizeUnit> label="Units" value={unit} width={150} options={UNITS} testid="is-unit" onChange={setUnit}
            why="Percent scales from the current size; inches and centimetres use the resolution below" />
          <span class="fg-label">Width</span>
          <span class="inline">
            <NumberField value={toUnit(w, 'w')} min={0.01} max={unit === 'percent' ? 10000 : 100000} decimals={dec} unit={unit === 'percent' ? '%' : unit} label="Width" testid="is-w" onChange={setWidth} chars={7} />
            <IconButton icon={link ? 'link' : 'unlink'} label="Keep proportions" on={link} small testid="is-link"
              why="Linked: changing one side changes the other so the picture is not squashed" onClick={() => setLink(!link)} />
          </span>
          <span class="fg-label">Height</span>
          <NumberField value={toUnit(h, 'h')} min={0.01} max={unit === 'percent' ? 10000 : 100000} decimals={dec} unit={unit === 'percent' ? '%' : unit} label="Height" testid="is-h" onChange={setHeight} chars={7} />
          <span class="fg-label" {...tip('Resolution', 'Pixels per inch for printing. It does not change the pixels, only the printed size')}>Resolution</span>
          <NumberField value={dpi} min={1} max={100000} unit="ppi" label="Resolution" testid="is-dpi" onChange={setDpi} />
          <span class="fg-label">Resample</span>
          <Select<Interpolation> label="Resample method" value={method} width={190} options={METHODS.map(([v, l]) => [v, l])} testid="is-method" onChange={setMethod} />
        </div>
        <p class="tx-why">{why}</p>
        <p class="tx-facts" data-testid="is-facts">
          {w} x {h} px, {mp.toFixed(mp < 10 ? 2 : 1)} megapixels (now {doc.width} x {doc.height} px)
        </p>
        {mp > 64 && <p class="tx-warn" role="alert">Over 64 megapixels: editing may be slow and the browser may run out of memory.</p>}
      </EnterApplies>
    </Modal>
  );
}
