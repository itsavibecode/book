// Tool implementations by id, and tool switching (key, Shift+key cycling, flyouts).
import { groupMember, openModal, toolGroup, toolId } from '@/app/state';
import { lassoFreeTool, lassoMagneticTool, lassoPolyTool, resetLassos } from './lasso';
import { quickSelectTool, wandTool } from './wand';
import { brushTool, eraserTool } from './brush';
import { fillTool } from './fill';
import { moveTool } from './move';
import { availableMembers, findGroup, groupOf, type GroupId, type ToolId } from './registry';
import { selectColumnTool, selectEllipseTool, selectRectTool, selectRowTool } from './select';
import { shapeEllipseTool, shapeRectTool } from './shape';
import { commitTextEdit, textTool } from './text';
import type { Tool } from './types';
import { eyedropperTool, handTool, zoomTool } from './view';
import { cropTool } from './crop';
import { perspectiveCropTool } from './perspectiveCrop';
import { straightenTool } from './straighten';
import { rulerTool } from './ruler';

export const TOOLS: Partial<Record<ToolId, Tool>> = {
  move: moveTool,
  selectRect: selectRectTool,
  selectEllipse: selectEllipseTool,
  selectRow: selectRowTool,
  selectColumn: selectColumnTool,
  lassoFree: lassoFreeTool,
  lassoPoly: lassoPolyTool,
  lassoMagnetic: lassoMagneticTool,
  wand: wandTool,
  quickSelect: quickSelectTool,
  brush: brushTool,
  eraser: eraserTool,
  fill: fillTool,
  text: textTool,
  shapeRect: shapeRectTool,
  shapeEllipse: shapeEllipseTool,
  hand: handTool,
  zoom: zoomTool,
  eyedropper: eyedropperTool,
  crop: cropTool,
  perspectiveCrop: perspectiveCropTool,
  straighten: straightenTool,
  ruler: rulerTool,
};

/** Listeners (the viewport) that must cancel in-progress gestures when the tool changes. */
const changeListeners = new Set<() => void>();
export function onToolChange(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

export function currentTool(): Tool | undefined {
  return TOOLS[toolId.peek()];
}

export function selectTool(id: ToolId): void {
  // Colour range is a dialog, not a canvas tool: picking it from the group opens the dialog and
  // leaves the current tool in place.
  if (id === 'colourRange') { openModal({ kind: 'sel', which: 'colourRange' }); return; }
  if (id === toolId.peek()) return;
  changeListeners.forEach((f) => f());
  resetLassos();
  if (id !== 'text') commitTextEdit();
  const g = groupOf(id);
  groupMember.value = { ...groupMember.peek(), [g.id]: id };
  toolGroup.value = g.id;
}

/** Selects the group's current member; when the group is already active, does nothing. */
export function selectGroup(g: GroupId): void {
  const grp = findGroup(g);
  const members = availableMembers(grp);
  if (!members.length) return;
  const current = groupMember.peek()[g];
  const pick = current && members.some((m) => m.id === current) ? current : members[0].id;
  selectTool(pick === 'colourRange' ? members[0].id : pick);
}

/** Shift+key: next available member of the group (selecting the group first if needed). */
export function cycleGroup(g: GroupId): void {
  const members = availableMembers(findGroup(g));
  if (!members.length) return;
  if (toolGroup.peek() !== g) { selectGroup(g); return; }
  const tools = members.filter((m) => m.id !== 'colourRange');
  const i = tools.findIndex((m) => m.id === toolId.peek());
  selectTool(tools[(i + 1) % tools.length].id);
}
