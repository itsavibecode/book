// Magic wand and Quick selection.
// Wand: one click selects similar colour around (or, with Contiguous off, everywhere like) the
// clicked pixel. Quick selection: paint over an object; each dab grows the selection out to the
// object's edges. Dragging adds (the first stroke starts a new selection), Alt-drag subtracts.
import {
  createQuickSelect, magicWand, refineMask, type Point, type QuickSelectLike,
} from '@/engine';
import { activeNode } from '@/app/layerOps';
import { previewSel } from '@/app/selectionState';
import { toast, toolOptions, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import type { SelectMode } from './options';
import { commitSelectionMask, gestureMode } from './selectCommon';
import type { Tool, ToolContext } from './types';

/** Node to sample when Sample all layers is off (the active layer, if it has pixels of its own). */
function sampleNode(ctx: ToolContext): string | undefined {
  const n = activeNode(ctx.tab);
  return n && n.type !== 'group' ? n.id : undefined;
}

export const wandTool: Tool = {
  id: 'wand',
  cursor: 'crosshair',
  onDown(ctx, p) {
    if (p.button !== 0) return;
    const { mode } = gestureMode(ctx, p);
    const o = toolOptions.peek().wand;
    const at = { x: Math.floor(p.doc.x), y: Math.floor(p.doc.y) };
    if (at.x < 0 || at.y < 0 || at.x >= ctx.doc.width || at.y >= ctx.doc.height) return;
    try {
      if (o.sampleAll) ctx.compositor.composite(ctx.doc);
      const m = magicWand(ctx.compositor, ctx.doc, at, {
        tolerance: o.tolerance, contiguous: o.contiguous, antialias: toolOptions.peek().select.antialias,
        sampleAllLayers: o.sampleAll, nodeId: o.sampleAll ? undefined : sampleNode(ctx),
      });
      commitSelectionMask(ctx.tab, m, mode);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  },
  onMove() {},
  onUp() {},
};

function makeQuickSelect(): Tool {
  let qs: QuickSelectLike | null = null;
  let mode: SelectMode = 'add';
  let tab: DocTab | null = null;
  let hover: Point | null = null;
  let subtract = false;
  let lastPreview = 0;

  const radius = () => Math.max(1, toolOptions.peek().quick.size / 2);
  const showPreview = (force = false) => {
    if (!qs || !tab) return;
    const t = performance.now();
    if (!force && t - lastPreview < 90) return;
    lastPreview = t;
    previewSel.value = { tabKey: tab.key, mask: qs.mask, matte: 'ants', additive: true, version: t };
  };
  const end = () => { qs = null; tab = null; previewSel.value = null; };

  return {
    id: 'quickSelect',
    cursor: 'none',
    onDown(ctx, p) {
      if (p.button !== 0) return;
      const o = toolOptions.peek().quick;
      const hasSel = !!ctx.doc.selection;
      subtract = p.alt;
      mode = p.alt ? (hasSel ? 'subtract' : 'replace') : hasSel ? 'add' : 'replace';
      if (p.alt && !hasSel) return;
      try {
        if (o.sampleAll) ctx.compositor.composite(ctx.doc);
        qs = createQuickSelect(ctx.compositor, ctx.doc, {
          sampleAllLayers: o.sampleAll, nodeId: o.sampleAll ? undefined : sampleNode(ctx), tolerance: toolOptions.peek().wand.tolerance,
        });
        tab = ctx.tab;
        qs.stroke(p.doc, radius());
        showPreview(true);
      } catch (e) {
        toast(errorText(e), 'error');
        end();
      }
    },
    onMove(ctx, p) {
      hover = p.doc;
      if (qs) {
        try {
          for (const c of p.coalesced) qs.stroke(c.doc, radius());
        } catch (e) { toast(errorText(e), 'error'); end(); }
        showPreview();
      }
      ctx.redrawOverlay();
    },
    onUp(ctx) {
      if (!qs || !tab) return;
      let m = qs.mask;
      const t = tab;
      const doMode = mode;
      end();
      try {
        if (toolOptions.peek().quick.autoEnhance) {
          m = refineMask(ctx.compositor, ctx.doc, m, { radius: 2, smooth: 20, feather: 0, contrast: 0, shiftEdge: 0 });
        }
        commitSelectionMask(t, m, doMode, 0);
      } catch (e) {
        toast(errorText(e), 'error');
      }
      ctx.redrawOverlay();
    },
    onCancel(ctx) { end(); ctx.redrawOverlay(); },
    onHover(ctx, p) { hover = p ? p.doc : null; if (p) subtract = p.alt; ctx.redrawOverlay(); },
    renderOverlay(ctx, g) {
      if (!hover) return;
      const s = ctx.toScreen(hover);
      const r = Math.max(2, radius() * ctx.view.zoom);
      g.save();
      g.lineWidth = 1;
      g.strokeStyle = 'rgba(0,0,0,0.7)';
      g.beginPath(); g.arc(s.x, s.y, r + 0.5, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.beginPath(); g.arc(s.x, s.y, Math.max(0.5, r - 0.5), 0, Math.PI * 2); g.stroke();
      // + or - in the middle says whether the stroke adds or subtracts.
      g.beginPath();
      g.moveTo(s.x - 4, s.y); g.lineTo(s.x + 4, s.y);
      if (!subtract) { g.moveTo(s.x, s.y - 4); g.lineTo(s.x, s.y + 4); }
      g.stroke();
      g.restore();
    },
  };
}

export const quickSelectTool = makeQuickSelect();
