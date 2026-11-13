// Edit > Transform's one-shot commands: Rotate 180 / 90, Flip, and Again (repeat the last
// matrix). Inside an open Free transform they change the box; otherwise each is one undo step.
import { commands as cmds, selectionFromMask, transformMask, type Command } from '@/engine';
import { applyFreeTransform, freeTx, lastTransform, refreshTransform, startCut, startFreeTransform, transformTargets } from './freeTransform';
import { activeTab, toast } from './state';
import { errorText } from './util';

/** Edit > Transform > Rotate 180 / 90 / Flip: inside a session they change the box; otherwise they apply at once. */
export function quickTransform(kind: 'rot180' | 'rot90cw' | 'rot90ccw' | 'flipH' | 'flipV'): void {
  const wasOpen = !!freeTx.peek();
  if (!wasOpen && !startFreeTransform('free', { quiet: true })) return;
  const s = freeTx.peek()!;
  if (s.warp) { toast('Apply or cancel the warp first'); return; }
  if (kind === 'rot180') s.box.turn(180);
  else if (kind === 'rot90cw') s.box.turn(90);
  else if (kind === 'rot90ccw') s.box.turn(-90);
  else s.box.flip(kind === 'flipH' ? 'h' : 'v');
  if (wasOpen) refreshTransform(); else applyFreeTransform();
}

/** Edit > Transform > Again: the last matrix on the current layers, as one step. */
export function transformAgain(): void {
  const last = lastTransform();
  if (!last) { toast('Transform something first; Again repeats the last transform'); return; }
  const tab = activeTab.peek();
  if (!tab) return;
  if (freeTx.peek()) applyFreeTransform();
  const doc = tab.doc;
  const ids = transformTargets(doc);
  if (!ids.length) { toast('Select a layer to transform'); return; }
  const { m, interp } = last;
  try {
    const n = doc.getNode(ids[0]);
    if (doc.selection && ids.length === 1 && n?.type === 'raster') {
      const r = startCut(tab, ids[0]);
      if (!r) return;
      const steps: Command[] = [r.cut];
      try {
        const c = cmds.transformNodes(doc, [r.id], m, interp); c.do(doc); steps.push(c);
        const merge = cmds.mergeDown(doc, r.id); merge.do(doc); steps.push(merge);
        const sc = cmds.setSelection(doc, selectionFromMask(transformMask(doc.selection!.mask, m, 'bilinear'))); sc.do(doc); steps.push(sc);
      } catch (e) { for (let i = steps.length - 1; i >= 0; i--) steps[i].undo(doc); throw e; }
      doc.history.record(cmds.batch('Transform again', steps));
    } else {
      doc.history.push(cmds.transformNodes(doc, ids, m, interp));
    }
  } catch (e) { toast(errorText(e), 'error'); }
}

