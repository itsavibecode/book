// The Liquify workspace: a full-screen sheet with the layer, the brush tools (push, bloat, pucker,
// twirl both ways, reconstruct, smooth), size, pressure and density, a mesh view, Reset, Cancel
// and Apply. Apply stores the field as an asset and adds or updates a liquify effect, so the
// result stays editable: reopening the effect resumes the same field. One undo step.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { commands as cmds, createEffect, createLiquify, type Command, type LiquifyLike, type Point } from '@/engine';
import { openEffectId } from '@/app/effectOps';
import { closeModal, confirmModal, documents, toast } from '@/app/state';
import { errorText } from '@/app/util';
import { Button, NumberField, Toggle } from '../../primitives/controls';
import { Modal } from '../../primitives/Modal';
import { tip } from '../../primitives/Tooltip';
import { ParamSlider } from '../ParamControls';
import { drawBrush, drawMesh, makePreview, maxShift, warpPreview, type FieldData, type Preview } from './liquifyRender';
import './editors.css';

type Tool = Parameters<LiquifyLike['dab']>[0];

const TOOLS: Array<{ value: Tool; label: string; why: string }> = [
  { value: 'push', label: 'Push', why: 'Drags pixels along with the brush, like pushing wet paint' },
  { value: 'bloat', label: 'Bloat', why: 'Swells what is under the brush; hold it still to keep growing' },
  { value: 'pucker', label: 'Pucker', why: 'Shrinks what is under the brush towards its centre' },
  { value: 'twirlCw', label: 'Twirl right', why: 'Turns what is under the brush clockwise while you hold it' },
  { value: 'twirlCcw', label: 'Twirl left', why: 'Turns what is under the brush anticlockwise while you hold it' },
  { value: 'reconstruct', label: 'Reconstruct', why: 'Paints the original back, a little at a time' },
  { value: 'smooth', label: 'Smooth', why: 'Evens out sharp kinks in the distortion without undoing it' },
];
/** Stationary tools keep working while the button is held still, this often (ms). */
const HOLD_MS = 40;

export function LiquifySheet({ top, tabKey, nodeId, effectId }: { top: boolean; tabKey: number; nodeId: string; effectId: string | null }) {
  const tab = documents.peek().find((t) => t.key === tabKey) ?? null;
  const doc = tab?.doc;
  const W = doc?.width ?? 1, H = doc?.height ?? 1;
  const existing = useMemo(() => {
    const n = doc?.getNode(nodeId);
    const e = effectId && n ? n.effects.find((x) => x.id === effectId) : undefined;
    const id = (e?.params.field as { asset?: string } | undefined)?.asset;
    const a = id ? doc!.assets.get(id) : undefined;
    return a?.kind === 'field' ? a : undefined;
  }, []);
  const liq = useMemo(() => { try { return doc ? createLiquify(doc, nodeId, existing) : null; } catch (e) { toast(errorText(e), 'error'); return null; } }, []);
  const [tool, setTool] = useState<Tool>('push');
  const [size, setSize] = useState(() => Math.round(Math.max(16, Math.min(400, Math.min(W, H) / 6))));
  const [pressure, setPressure] = useState(60);
  const [density, setDensity] = useState(50);
  const [mesh, setMesh] = useState(false);
  const [dirty, setDirty] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const prev = useRef<Preview | null>(null);
  const cursor = useRef<Point | null>(null);
  const frame = useRef(0);
  const opts = useRef({ tool, size, pressure, density, mesh });
  opts.current = { tool, size, pressure, density, mesh };
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const layer = useMemo(() => { try { return tab ? tab.compositor.renderNode(tab.doc, nodeId) : null; } catch { return null; } }, []);

  const field = (): FieldData | null => {
    if (!liq) return null;
    const a = liq.toAsset('Liquify');
    return a.kind === 'field' ? a : null;
  };

  /** Redraws the picture (when warped is true) and the overlay on the next frame. */
  const paint = (warped = true) => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const p = prev.current, f = field(), c = view.current, o = over.current;
      if (!p || !f || !c || !o) return;
      if (warped) c.getContext('2d')!.putImageData(warpPreview(p, f), 0, 0);
      const g = o.getContext('2d')!, dpr = window.devicePixelRatio || 1, scale = o.clientWidth / W;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, o.clientWidth, o.clientHeight);
      if (opts.current.mesh) drawMesh(g, f, W, H, scale);
      const cp = cursor.current;
      if (cp) drawBrush(g, cp.x * scale, cp.y * scale, (opts.current.size / 2) * scale);
    });
  };

  // Fit the picture to the stage and build the reduced copy once the stage has a size.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const k = Math.min((r.width - 16) / W, (r.height - 16) / H);
      if (k > 0) setBox({ w: Math.max(1, Math.floor(W * k)), h: Math.max(1, Math.floor(H * k)) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!box || !layer) return;
    const dpr = window.devicePixelRatio || 1;
    if (!prev.current) prev.current = makePreview(layer, box.w * dpr, box.h * dpr);
    const c = view.current, o = over.current;
    if (c) { c.width = prev.current.pw; c.height = prev.current.ph; }
    if (o) { o.width = Math.round(box.w * dpr); o.height = Math.round(box.h * dpr); }
    paint();
  }, [box]);
  useEffect(() => { paint(false); }, [mesh, size]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const toDoc = (e: PointerEvent): Point => {
    const r = over.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const dab = (at: Point, from: Point, pen = 1) => {
    if (!liq) return;
    const o = opts.current;
    liq.dab(o.tool, at, from, o.size, (o.pressure / 100) * pen, o.density / 100);
    if (!dirty) setDirty(true);
    paint();
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !liq) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    el.focus();
    const pen = () => (e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 1);
    let last = toDoc(e);
    cursor.current = last;
    if (opts.current.tool !== 'push') dab(last, last, pen());
    const hold = opts.current.tool === 'push' ? 0 : window.setInterval(() => dab(last, last, pen()), HOLD_MS);
    const move = (ev: PointerEvent) => {
      for (const c of ev.getCoalescedEvents?.() ?? [ev]) {
        const at = toDoc(c);
        const p = c.pointerType === 'pen' && c.pressure > 0 ? c.pressure : 1;
        if (opts.current.tool === 'push') dab(at, last, p);
        else if (Math.hypot(at.x - last.x, at.y - last.y) > opts.current.size / 10) dab(at, at, p);
        else continue;
        last = at;
      }
      cursor.current = last;
      paint(false);
    };
    const up = () => {
      window.clearInterval(hold);
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const onHover = (e: PointerEvent) => { if (!e.buttons) { cursor.current = toDoc(e); paint(false); } };

  // Keyboard: arrows move the brush (Shift pushes along), Enter or Space applies the tool once,
  // [ and ] change the size.
  const onKey = (e: KeyboardEvent) => {
    const step = Math.max(W, H) / 50;
    const c = cursor.current ?? { x: W / 2, y: H / 2 };
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (d[e.key]) {
      const n = { x: Math.max(0, Math.min(W, c.x + d[e.key][0])), y: Math.max(0, Math.min(H, c.y + d[e.key][1])) };
      cursor.current = n;
      if (e.shiftKey && opts.current.tool === 'push') dab(n, c); else paint(false);
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (opts.current.tool === 'push') { toast('Push moves with the brush: hold Shift and use the arrow keys'); }
      else dab(c, c);
    } else if (e.key === '[' || e.key === ']') {
      setSize((s) => Math.max(4, Math.min(1000, Math.round(s * (e.key === ']' ? 1.15 : 1 / 1.15)))));
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const close = () => closeModal('liquify');
  const cancel = async () => {
    if (dirty && !(await confirmModal({ title: 'Discard liquify changes?', body: 'The strokes made since the workspace opened will be lost.', confirmLabel: 'Discard', danger: true }))) return;
    close();
  };
  const reset = () => { liq?.reset(); setDirty(true); paint(); };
  const apply = () => {
    if (!tab || !liq || !doc) { close(); return; }
    const f = field();
    const n = doc.getNode(nodeId);
    if (!f || !n) { close(); return; }
    if (!effectId && maxShift(f) === 0) { close(); return; }
    const asset = liq.toAsset('Liquify');
    const steps: Command[] = [cmds.putAsset(doc, asset)];
    let openId = effectId;
    if (effectId && n.effects.some((e) => e.id === effectId)) {
      steps.push(cmds.updateEffect(doc, nodeId, effectId, { params: { field: { asset: asset.id } } }));
    } else {
      const e = createEffect('liquify');
      e.params.field = { asset: asset.id };
      steps.push(cmds.addEffect(doc, nodeId, e));
      openId = e.id;
    }
    // The field this replaces is deleted in the same step when nothing else uses it.
    const old = existing?.id;
    let rm: Command | null | undefined;
    if (old) steps.push({ label: 'Liquify', do(d) { if (rm === undefined) { try { rm = cmds.removeAsset(d, old); } catch { rm = null; } } rm?.do(d); }, undo(d) { rm?.undo(d); } });
    try { doc.history.push(cmds.batch('Liquify', steps)); } catch (err) { toast(errorText(err), 'error'); return; }
    openEffectId.value = openId;
    close();
  };

  const toolWhy = TOOLS.find((t) => t.value === tool)?.why ?? '';
  const sizeMax = Math.max(50, Math.min(1000, Math.round(Math.max(W, H))));
  const drag = { begin: () => 'liquify-ui', end: () => {} };
  return (
    <Modal
      title="Liquify" onCancel={() => void cancel()} top={top} variant="sheet" testid="liquify"
      footer={<>
        <Button onClick={reset} data-testid="liquify-reset" {...tip('Reset', 'Removes every distortion, including earlier sessions, so the layer is back to its own pixels')}>Reset</Button>
        <span class="spacer" />
        <Button onClick={() => void cancel()} data-testid="liquify-cancel">Cancel</Button>
        <Button variant="primary" onClick={apply} data-testid="liquify-apply">Apply</Button>
      </>}
    >
      <div class="lq-body">
        <div class="lq-side">
          <div class="seg ed-tabs lq-tools" role="radiogroup" aria-label="Liquify tool" data-testid="liquify-tools">
            {TOOLS.map((t) => (
              <button key={t.value} type="button" role="radio" aria-checked={t.value === tool} class={t.value === tool ? 'on' : ''} data-value={t.value} onClick={() => setTool(t.value)} {...tip(t.label, t.why)}>{t.label}</button>
            ))}
          </div>
          <p class="ed-note">{toolWhy}.</p>
          <div class="fx-param">
            <span class="fx-param-label" {...tip('Size', 'Brush diameter in document pixels. [ and ] change it', undefined, 'left')}>Size</span>
            <span class="fx-param-ctl">
              <ParamSlider value={size} min={4} max={sizeMax} step={1} label="Brush size" drag={drag} onInput={(v) => setSize(v)} testid="liquify-size-slider" />
              <NumberField label="Brush size value" value={size} min={4} max={sizeMax} unit="px" testid="liquify-size" onChange={setSize} />
            </span>
          </div>
          <div class="fx-param">
            <span class="fx-param-label" {...tip('Pressure', 'How strongly each dab moves the pixels; low values build up gently. A pen\'s own pressure scales it further', undefined, 'left')}>Pressure</span>
            <span class="fx-param-ctl">
              <ParamSlider value={pressure} min={1} max={100} step={1} label="Pressure" drag={drag} onInput={(v) => setPressure(v)} testid="liquify-pressure-slider" />
              <NumberField label="Pressure value" value={pressure} min={1} max={100} unit="%" testid="liquify-pressure" onChange={setPressure} />
            </span>
          </div>
          <div class="fx-param">
            <span class="fx-param-label" {...tip('Density', 'How the strength falls off towards the brush edge: low is soft and centred, high moves the whole brush area evenly', undefined, 'left')}>Density</span>
            <span class="fx-param-ctl">
              <ParamSlider value={density} min={0} max={100} step={1} label="Density" drag={drag} onInput={(v) => setDensity(v)} testid="liquify-density-slider" />
              <NumberField label="Density value" value={density} min={0} max={100} unit="%" testid="liquify-density" onChange={setDensity} />
            </span>
          </div>
          <Toggle label="Show mesh" checked={mesh} testid="liquify-mesh" onChange={setMesh} why="Draws a grid that bends with the distortion, to see exactly what moved" />
          <p class="ed-note">Arrow keys move the brush; Shift with the arrows pushes; Enter applies the other tools once.</p>
        </div>
        <div ref={stage} class="lq-stage" data-testid="liquify-stage">
          {!layer && <p class="ed-note">This layer could not be drawn for liquify.</p>}
          {layer && box && (
            <div class="lq-pic checker" style={{ width: `${box.w}px`, height: `${box.h}px` }}>
              <canvas ref={view} class="lq-view" />
              <canvas
                ref={over} class="lq-over" tabIndex={0} role="application" data-testid="liquify-canvas"
                aria-label="Layer to liquify. Arrow keys move the brush, Shift and arrows push, Enter applies the tool, [ and ] change the size"
                onPointerDown={onDown} onPointerMove={onHover} onPointerLeave={() => { cursor.current = null; paint(false); }} onKeyDown={onKey}
              />
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
