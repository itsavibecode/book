// Effects side of the menus and palette (0.3.0): Image > Adjustments, auto corrections, Photo
// presets, watermark, flatten and apply; the Filter menu by category; Layer > New adjustment
// layer, New fill layer, Layer style, clipping and the effects clipboard; View > compare.
import { usable } from '@/ui/effects/AddEffect';
import { defineCommands, type AppCommand } from './commands';
import { compareSplit, toggleSplit } from './compare';
import * as F from './effectOps';
import { activeNode } from './layerOps';
import { activeTab, openModal } from './state';

const hasDoc = () => !!activeTab.value;
const hasLayer = () => !!activeNode(activeTab.value);
const isAdjustment = () => activeNode(activeTab.value)?.type === 'adjustment';
const hasEffects = () => !!activeNode(activeTab.value)?.effects.length;

const FILTER_ORDER = ['Blur', 'Sharpen', 'Noise', 'Pixelate', 'Stylise', 'Distort', 'Lens'];

export function registerEffectCommands(): void {
  const list: AppCommand[] = [];
  const adjusts = F.definitions(['adjust']).filter(usable).sort((a, b) => (a.category === b.category ? 0 : a.category === 'Tone' ? -1 : 1));
  for (const d of adjusts) {
    list.push({
      id: `adjust.${d.type}`, submenu: 'Adjustments', title: d.name, category: 'Image', keywords: `adjustment ${d.category} ${d.summary}`,
      enabled: hasDoc, run: () => F.adjustFromMenu(d.type),
    });
  }
  list.push(
    { id: 'image.autoLevels', title: 'Auto levels', category: 'Image', keys: ['Mod+Shift+L'], keywords: 'automatic levels black white point stretch', enabled: hasLayer, run: () => F.autoCorrect('levels') },
    { id: 'image.autoContrast', title: 'Auto contrast', category: 'Image', keys: ['Mod+Alt+Shift+L'], keywords: 'automatic contrast stretch', enabled: hasLayer, run: () => F.autoCorrect('contrast') },
    { id: 'image.autoColour', title: 'Auto colour', category: 'Image', keys: ['Mod+Shift+B'], keywords: 'automatic color colour cast white balance', enabled: hasLayer, run: () => F.autoCorrect('colour') },
    { id: 'image.autoEnhance', title: 'Auto enhance', category: 'Image', keywords: 'automatic enhance improve fix', enabled: hasLayer, run: () => F.autoCorrect('enhance') },
    { id: 'image.presets', title: 'Photo presets...', category: 'Image', keywords: 'looks filters warm cool vintage vivid dramatic black white', enabled: hasDoc, run: () => openModal({ kind: 'presets' }) },
    { id: 'image.watermark', title: 'Add watermark...', category: 'Image', keywords: 'copyright text logo tiled stamp', enabled: hasDoc, run: () => openModal({ kind: 'watermark' }) },
    { id: 'image.flattenEffects', title: 'Flatten effects', category: 'Image', keywords: 'bake apply effects styles rasterise', enabled: () => hasLayer() && !isAdjustment() && hasEffects(), run: F.flattenEffects },
    { id: 'image.applyAdjustment', title: 'Apply adjustment layer', category: 'Image', keywords: 'bake merge adjustment layer into layer below', enabled: isAdjustment, run: F.applyAdjustmentLayer },
  );

  const filters = F.definitions(['filter']).filter(usable);
  for (const cat of [...FILTER_ORDER, ...new Set(filters.map((d) => d.category).filter((c) => !FILTER_ORDER.includes(c)))]) {
    for (const d of filters.filter((x) => x.category === cat).sort((a, b) => a.name.localeCompare(b.name))) {
      // Liquify opens its workspace first, so its entry ends in an ellipsis.
      list.push({ id: `filter.${d.type}`, submenu: cat, title: d.editor === 'liquify' ? `${d.name}...` : d.name, category: 'Filter', keywords: `filter ${cat} ${d.summary}`, enabled: hasLayer, run: () => F.filterFromMenu(d.type) });
    }
  }

  for (const d of adjusts) {
    list.push({ id: `adjLayer.${d.type}`, submenu: 'New adjustment layer', title: d.name, category: 'Layer', keywords: `adjustment layer ${d.summary}`, enabled: hasDoc, run: () => F.addAdjustmentLayer(d.type) });
  }
  list.push(
    { id: 'fillLayer.solid', submenu: 'New fill layer', title: 'Solid colour', category: 'Layer', keywords: 'fill layer colour color', enabled: hasDoc, run: () => F.addFillLayer('solid') },
    { id: 'fillLayer.gradient', submenu: 'New fill layer', title: 'Gradient', category: 'Layer', keywords: 'fill layer gradient', enabled: hasDoc, run: () => F.addFillLayer('gradient') },
    { id: 'fillLayer.pattern', submenu: 'New fill layer', title: 'Pattern', category: 'Layer', keywords: 'fill layer pattern texture', enabled: hasDoc, run: () => F.addFillLayer('pattern') },
  );
  for (const d of F.definitions(['style']).filter(usable)) {
    list.push({
      id: `style.${d.type}`, submenu: 'Layer style', title: d.name, category: 'Layer', keywords: `layer style ${d.summary}`,
      enabled: () => hasLayer() && !isAdjustment(),
      run: () => { const t = activeTab.peek(); const n = activeNode(t); if (t && n) F.addEffect(t, n.id, d.type); },
    });
  }
  list.push(
    { id: 'layer.clip', title: 'Create or release clipping mask', category: 'Layer', keys: ['Mod+Alt+G'], keywords: 'clip clipping mask base', enabled: hasLayer, run: () => F.toggleClip() },
    { id: 'layer.copyEffects', title: 'Copy effects', category: 'Layer', keywords: 'copy layer style effects', enabled: hasEffects, run: () => F.copyEffects() },
    { id: 'layer.pasteEffects', title: 'Paste effects', category: 'Layer', keywords: 'paste layer style effects', enabled: () => hasLayer() && !!F.fxClipboard.value?.length, run: () => F.pasteEffects() },
    { id: 'layer.clearEffects', title: 'Clear effects', category: 'Layer', keywords: 'remove delete layer style effects', enabled: hasEffects, run: () => F.clearEffects() },
    { id: 'view.compareSplit', title: 'Before and after split', category: 'View', keys: ['Shift+Y'], keywords: 'compare before after original effects split', enabled: hasDoc, checked: () => compareSplit.value !== null, run: toggleSplit },
  );
  defineCommands(list);
}
