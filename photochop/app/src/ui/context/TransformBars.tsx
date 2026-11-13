// Context bars for free transform and warp, and the reference-point grid. The bar fits at 1280 px
// with the right panel open: skew, interpolation and the reference point live in a More chip.
import type { Interpolation, WarpPreset } from '@/engine';
import {
  applyFreeTransform, cancelFreeTransform, freeTx, setTransformFields, setTransformInterp, setTransformLink, setTransformMode,
  setTransformRef, setWarpPreset,
} from '@/app/freeTransform';
import type { TxMode } from '@/app/transformModel';
import { compact } from '@/app/state';
import { Button, IconButton, NumberField, Select, SliderField } from '../primitives/controls';
import { tip } from '../primitives/Tooltip';
import { MoreChip } from '../MoreChip';

const Sep = () => <span class="vsep" aria-hidden="true" />;
const r1 = (v: number) => Math.round(v * 10) / 10;

export const INTERP_OPTIONS: Array<[Interpolation, string]> = [['bicubic', 'Bicubic'], ['bilinear', 'Bilinear'], ['nearest', 'Nearest neighbour']];
export const INTERP_WHY = 'Bicubic keeps photos sharpest; Bilinear is softer; Nearest neighbour keeps hard pixel edges for pixel art and screenshots';

const MODES: Array<[TxMode, string]> = [['free', 'Free'], ['skew', 'Skew'], ['distort', 'Distort'], ['perspective', 'Perspective'], ['warp', 'Warp']];
const PRESETS: Array<[WarpPreset, string]> = [['none', 'Custom'], ['arc', 'Arc'], ['arch', 'Arch'], ['bulge', 'Bulge'], ['flag', 'Flag'], ['wave', 'Wave'], ['fisheye', 'Fisheye'], ['squeeze', 'Squeeze']];

/** 3 x 3 grid of reference points: rotation and typed scale happen about the chosen one. */
export function RefGrid({ fx, fy, onPick, big }: { fx: number; fy: number; onPick(fx: number, fy: number): void; big?: boolean }) {
  const names = [['Top left', 'Top', 'Top right'], ['Left', 'Centre', 'Right'], ['Bottom left', 'Bottom', 'Bottom right']];
  return (
    <div class={`ref-grid${big ? ' big' : ''}`} role="radiogroup" aria-label="Reference point" data-testid="ref-grid">
      {[0, 0.5, 1].map((y, r) => [0, 0.5, 1].map((x, c) => {
        const on = Math.abs(fx - x) < 1e-6 && Math.abs(fy - y) < 1e-6;
        return (
          <button
            key={`${r}${c}`} type="button" role="radio" aria-checked={on} class={on ? 'on' : ''} aria-label={names[r][c]}
            data-testid={`ref-${r}${c}`} onClick={() => onPick(x, y)} {...tip(`Reference point: ${names[r][c].toLowerCase()}`)}
          ><span /></button>
        );
      }))}
    </div>
  );
}

function ModeSelect({ mode }: { mode: TxMode }) {
  return (
    <Select<TxMode> label="Transform mode" value={mode} width={124} testid="tx-mode" options={MODES}
      why="Free scales and rotates. Skew slants the sides, Distort moves each corner, Perspective moves corners in pairs, Warp bends the layer with a grid. Ctrl-drag a corner distorts in Free mode too"
      onChange={(m) => { void setTransformMode(m); }} />
  );
}

function Finish() {
  return (
    <>
      <Button variant="small" onClick={cancelFreeTransform} data-testid="tx-cancel" {...tip('Cancel', 'Puts the layers back as they were', 'Esc')}>Cancel</Button>
      <Button variant="small" class="primary" onClick={applyFreeTransform} data-testid="tx-apply" {...tip('Apply', 'Commits the transform as one undo step', 'Enter')}>Apply</Button>
    </>
  );
}

export function FreeTransformBar() {
  const s = freeTx.value;
  if (!s) return null;
  const b = s.box;
  if (s.warp) {
    return (
      <>
        <ModeSelect mode={s.mode} />
        <Select<WarpPreset> label="Warp style" value={s.warp.preset} width={112} testid="warp-preset" options={PRESETS}
          why="A ready-made bend to start from; drag any point of the grid to shape it yourself" onChange={(p) => setWarpPreset(p, s.warp!.bend)} />
        <SliderField label="Bend" value={s.warp.bend} min={-100} max={100} unit="%" sliderWidth={80} testid="warp-bend"
          why="How strongly the style bends the layer; negative values bend the other way" onChange={(v) => setWarpPreset(s.warp!.preset === 'none' ? 'arc' : s.warp!.preset, v)} />
        <Select<Interpolation> label="Interpolation" value={s.interp} width={150} options={INTERP_OPTIONS} why={INTERP_WHY} testid="tx-interp" onChange={setTransformInterp} />
        <Sep />
        <Finish />
      </>
    );
  }
  const ref = b.refDoc();
  const ff = b.refFraction();
  const quad = b.distorted;
  const why = quad ? 'Distorted: drag the corners to change the shape' : undefined;
  return (
    <>
      <span class="ctl"><span class="ctl-label" {...tip('X', 'Horizontal position of the reference point, in document pixels')}>X</span>
        <NumberField value={r1(ref.x)} min={-99999} max={99999} decimals={1} unit="px" label="Reference point X" testid="tx-x" onChange={(v) => setTransformFields({ x: v })} /></span>
      <span class="ctl"><span class="ctl-label" {...tip('Y', 'Vertical position of the reference point, in document pixels')}>Y</span>
        <NumberField value={r1(ref.y)} min={-99999} max={99999} decimals={1} unit="px" label="Reference point Y" testid="tx-y" onChange={(v) => setTransformFields({ y: v })} /></span>
      <span class="ctl" {...(why ? tip('Width', why) : {})}><span class="ctl-label">W</span>
        <NumberField value={r1(b.sx * 100)} min={-9999} max={9999} decimals={1} unit="%" label="Width percent" testid="tx-w" onChange={(v) => setTransformFields({ w: v })} /></span>
      <IconButton icon={s.link ? 'link' : 'unlink'} label="Keep proportions" on={s.link} small testid="tx-link"
        why="Linked: typing a width changes the height by the same share, and the other way round" onClick={() => setTransformLink(!s.link)} />
      <span class="ctl"><span class="ctl-label">H</span>
        <NumberField value={r1(b.sy * 100)} min={-9999} max={9999} decimals={1} unit="%" label="Height percent" testid="tx-h" onChange={(v) => setTransformFields({ h: v })} /></span>
      <span class="ctl"><span class="ctl-label" {...tip('Angle', 'Rotation in degrees, clockwise, about the reference point. Negative values turn anticlockwise; Shift-drag outside a corner snaps to 15 degree steps')}>Angle</span>
        <NumberField value={r1(b.angle)} min={-999} max={999} decimals={1} unit="°" label="Angle" testid="tx-angle" onChange={(v) => setTransformFields({ angle: v })} /></span>
      <ModeSelect mode={s.mode} />
      <MoreChip why="Skew, interpolation and the reference point" testid="tx-more">
        <div class="more-grid">
          <span class="ctl"><span class="ctl-label" {...tip('Skew horizontal', 'Slants the top and bottom sideways, in degrees')}>Skew H</span>
            <NumberField value={r1(b.skx)} min={-999} max={999} decimals={1} unit="°" label="Skew horizontal" testid="tx-skx" onChange={(v) => setTransformFields({ skx: v })} /></span>
          <span class="ctl"><span class="ctl-label" {...tip('Skew vertical', 'Slants the left and right sides up or down, in degrees')}>Skew V</span>
            <NumberField value={r1(b.sky)} min={-999} max={999} decimals={1} unit="°" label="Skew vertical" testid="tx-sky" onChange={(v) => setTransformFields({ sky: v })} /></span>
          <Select<Interpolation> label="Interpolation" value={s.interp} width={160} options={INTERP_OPTIONS} why={INTERP_WHY} testid="tx-interp" onChange={setTransformInterp} />
          <span class="ctl-label">Reference point</span>
          <RefGrid fx={ff.fx} fy={ff.fy} big={compact.value} onPick={setTransformRef} />
        </div>
      </MoreChip>
      <Sep />
      <Finish />
    </>
  );
}
