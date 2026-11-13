// Transform side of the menus: Edit > Free transform and Transform, the Image menu (size,
// canvas, rotate, flip, trim, reveal, crop to selection), Layer > Align and Distribute, and the
// View menu's rulers, guides, grid and snapping. Kept apart from registerCommands.ts.
import { activeNode } from './layerOps';
import { defineCommands, type AppCommand } from './commands';
import { clearGuides, setAids, viewAids, type ViewAids } from './guides';
import { startFreeTransform, freeTx } from './freeTransform';
import { quickTransform, transformAgain } from './transformQuick';
import * as I from './imageOps';
import { activeTab, openModal, pixelGrid, type TxDialog } from './state';

const hasDoc = () => !!activeTab.value;
const hasSel = () => !!activeTab.value?.doc.selection;
const hasLayer = () => !!activeNode(activeTab.value);
const open = (which: TxDialog) => () => openModal({ kind: 'tx', which });

/** Ctrl T and Ctrl Shift T belong to the browser in a normal tab; they work in the installed app. */
function isStandalone(): boolean {
  try { return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true; } catch { return false; }
}

const flag = (k: keyof ViewAids) => () => !!viewAids.value[k];
const toggle = (k: keyof ViewAids) => () => setAids({ [k]: !viewAids.peek()[k] } as Partial<ViewAids>);

export function registerTransformCommands(): void {
  const app = isStandalone();
  const ft = app ? ['Mod+T', 'Mod+Alt+T'] : ['Mod+Alt+T', 'Mod+T'];
  const again = app ? ['Mod+Shift+T', 'Mod+Alt+Shift+T'] : ['Mod+Alt+Shift+T', 'Mod+Shift+T'];
  const T = 'Transform';
  const list: AppCommand[] = [
    // Edit
    { id: 'edit.freeTransform', title: 'Free transform', category: 'Edit', keys: ft, keywords: 'scale rotate resize move handles', enabled: () => hasLayer() || !!freeTx.value, run: () => { startFreeTransform('free'); } },
    { id: 'transform.scale', submenu: T, title: 'Scale', category: 'Edit', keywords: 'transform resize', enabled: hasLayer, run: () => { startFreeTransform('free'); } },
    { id: 'transform.rotate', submenu: T, title: 'Rotate', category: 'Edit', keywords: 'transform turn angle', enabled: hasLayer, run: () => { startFreeTransform('free'); } },
    { id: 'transform.skew', submenu: T, title: 'Skew', category: 'Edit', keywords: 'transform slant shear', enabled: hasLayer, run: () => { startFreeTransform('skew'); } },
    { id: 'transform.distort', submenu: T, title: 'Distort', category: 'Edit', keywords: 'transform corners free', enabled: hasLayer, run: () => { startFreeTransform('distort'); } },
    { id: 'transform.perspective', submenu: T, title: 'Perspective', category: 'Edit', keywords: 'transform keystone', enabled: hasLayer, run: () => { startFreeTransform('perspective'); } },
    { id: 'transform.warp', submenu: T, title: 'Warp', category: 'Edit', keywords: 'transform bend arc bulge flag wave mesh', enabled: hasLayer, run: () => { startFreeTransform('warp'); } },
    { id: 'transform.rot180', submenu: T, title: 'Rotate 180°', category: 'Edit', keywords: 'transform turn upside down', enabled: hasLayer, run: () => quickTransform('rot180') },
    { id: 'transform.rot90cw', submenu: T, title: 'Rotate 90° clockwise', category: 'Edit', keywords: 'transform turn right', enabled: hasLayer, run: () => quickTransform('rot90cw') },
    { id: 'transform.rot90ccw', submenu: T, title: 'Rotate 90° anticlockwise', category: 'Edit', keywords: 'transform turn left counterclockwise', enabled: hasLayer, run: () => quickTransform('rot90ccw') },
    { id: 'transform.flipH', submenu: T, title: 'Flip horizontal', category: 'Edit', keywords: 'transform mirror', enabled: hasLayer, run: () => quickTransform('flipH') },
    { id: 'transform.flipV', submenu: T, title: 'Flip vertical', category: 'Edit', keywords: 'transform mirror upside', enabled: hasLayer, run: () => quickTransform('flipV') },
    { id: 'transform.again', submenu: T, title: 'Again', category: 'Edit', keys: again, keywords: 'transform repeat last', enabled: hasLayer, run: transformAgain },

    // Image
    { id: 'image.size', title: 'Image size...', category: 'Image', keys: ['Mod+Alt+I'], keywords: 'resize resample scale pixels dpi resolution', enabled: hasDoc, run: open('imageSize') },
    { id: 'image.canvasSize', title: 'Canvas size...', category: 'Image', keys: ['Mod+Alt+C'], keywords: 'extend border anchor', enabled: hasDoc, run: open('canvasSize') },
    { id: 'image.rot180', submenu: 'Rotate canvas', title: '180°', category: 'Image', keywords: 'rotate canvas image upside down', enabled: hasDoc, run: () => { I.rotateCanvas(180); } },
    { id: 'image.rot90cw', submenu: 'Rotate canvas', title: '90° clockwise', category: 'Image', keywords: 'rotate canvas image right portrait landscape', enabled: hasDoc, run: () => { I.rotateCanvas(90); } },
    { id: 'image.rot90ccw', submenu: 'Rotate canvas', title: '90° anticlockwise', category: 'Image', keywords: 'rotate canvas image left counterclockwise', enabled: hasDoc, run: () => { I.rotateCanvas(-90); } },
    { id: 'image.rotArbitrary', submenu: 'Rotate canvas', title: 'Arbitrary...', category: 'Image', keywords: 'rotate canvas image angle degrees', enabled: hasDoc, run: open('rotate') },
    { id: 'image.flipH', submenu: 'Rotate canvas', title: 'Flip canvas horizontal', category: 'Image', keywords: 'mirror image canvas', enabled: hasDoc, run: () => { I.flipCanvas('h'); } },
    { id: 'image.flipV', submenu: 'Rotate canvas', title: 'Flip canvas vertical', category: 'Image', keywords: 'mirror image canvas upside', enabled: hasDoc, run: () => { I.flipCanvas('v'); } },
    { id: 'image.cropToSel', title: 'Crop to selection', category: 'Image', keywords: 'crop trim selection bounds', enabled: hasSel, run: I.cropToSelection },
    { id: 'image.trim', title: 'Trim...', category: 'Image', keywords: 'crop border transparent edges', enabled: hasDoc, run: open('trim') },
    { id: 'image.revealAll', title: 'Reveal all', category: 'Image', keywords: 'grow canvas show hidden outside', enabled: hasDoc, run: () => { I.revealAll(); } },

    // Layer: align and distribute
    { id: 'layer.alignLeft', submenu: 'Align', title: 'Left edges', category: 'Layer', keywords: 'align left', enabled: hasLayer, run: () => I.align('left') },
    { id: 'layer.alignHCenter', submenu: 'Align', title: 'Horizontal centres', category: 'Layer', keywords: 'align centre center', enabled: hasLayer, run: () => I.align('hcenter') },
    { id: 'layer.alignRight', submenu: 'Align', title: 'Right edges', category: 'Layer', keywords: 'align right', enabled: hasLayer, run: () => I.align('right') },
    { id: 'layer.alignTop', submenu: 'Align', title: 'Top edges', category: 'Layer', keywords: 'align top', enabled: hasLayer, run: () => I.align('top') },
    { id: 'layer.alignVMiddle', submenu: 'Align', title: 'Vertical centres', category: 'Layer', keywords: 'align middle', enabled: hasLayer, run: () => I.align('vmiddle') },
    { id: 'layer.alignBottom', submenu: 'Align', title: 'Bottom edges', category: 'Layer', keywords: 'align bottom', enabled: hasLayer, run: () => I.align('bottom') },
    { id: 'layer.distributeH', submenu: 'Distribute', title: 'Horizontal spacing', category: 'Layer', keywords: 'distribute even gaps space', enabled: hasLayer, run: () => I.distribute('h') },
    { id: 'layer.distributeV', submenu: 'Distribute', title: 'Vertical spacing', category: 'Layer', keywords: 'distribute even gaps space', enabled: hasLayer, run: () => I.distribute('v') },

    // View
    { id: 'view.rulers', title: 'Rulers', category: 'View', keys: ['Mod+R'], keywords: 'show hide measure units', checked: flag('rulers'), run: toggle('rulers') },
    { id: 'view.grid', title: 'Grid', category: 'View', keys: ["Mod+'"], keywords: 'show hide lines spacing', checked: flag('grid'), run: toggle('grid') },
    { id: 'view.pixelGrid', title: 'Pixel grid', category: 'View', keywords: 'show hide pixels zoom', checked: () => pixelGrid.value, run: () => { pixelGrid.value = !pixelGrid.peek(); } },
    { id: 'view.guides', submenu: 'Guides', title: 'Show guides', category: 'View', keys: ['Mod+;'], keywords: 'show hide guides', checked: flag('guides'), run: toggle('guides') },
    { id: 'view.newGuide', submenu: 'Guides', title: 'New guide...', category: 'View', keywords: 'add guide position', enabled: hasDoc, run: open('newGuide') },
    { id: 'view.lockGuides', submenu: 'Guides', title: 'Lock guides', category: 'View', keywords: 'protect guides', checked: flag('lockGuides'), run: toggle('lockGuides') },
    { id: 'view.clearGuides', submenu: 'Guides', title: 'Clear guides', category: 'View', keywords: 'remove delete all guides', enabled: () => !!activeTab.value?.doc.guides.length, run: clearGuides },
    { id: 'view.snap', submenu: 'Snap', title: 'Snap', category: 'View', keys: ['Mod+Shift+;', 'Mod+Shift+:'], keywords: 'snapping magnet align', checked: flag('snap'), run: toggle('snap') },
    { id: 'view.snapGuides', submenu: 'Snap', title: 'Snap to guides', category: 'View', keywords: 'snapping', checked: flag('snapGuides'), run: toggle('snapGuides') },
    { id: 'view.snapGrid', submenu: 'Snap', title: 'Snap to grid', category: 'View', keywords: 'snapping', checked: flag('snapGrid'), run: toggle('snapGrid') },
    { id: 'view.snapDocument', submenu: 'Snap', title: 'Snap to document edges and centre', category: 'View', keywords: 'snapping canvas bounds', checked: flag('snapDocument'), run: toggle('snapDocument') },
    { id: 'view.snapLayers', submenu: 'Snap', title: 'Snap to layers', category: 'View', keywords: 'snapping objects edges', checked: flag('snapLayers'), run: toggle('snapLayers') },
    { id: 'view.smartGuides', title: 'Smart guides', category: 'View', keywords: 'alignment magenta lines distance', checked: flag('smartGuides'), run: toggle('smartGuides') },
  ];
  defineCommands(list);
}
