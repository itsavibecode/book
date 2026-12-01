// Liquify in the effect stack: the strokes live in a field asset made in the workspace, so the
// row offers to open the workspace again (it resumes the same field) instead of sliders.
import { openLiquify } from '@/app/effectOps';
import { tip } from '../../primitives/Tooltip';
import { registerEditor, type EffectEditorProps } from './registry';
import './editors.css';

function LiquifyRow({ tab, nodeId, effect }: EffectEditorProps) {
  const id = (effect.params.field as { asset?: string } | undefined)?.asset ?? '';
  const a = id ? tab.doc.assets.get(id) : undefined;
  const missing = !!id && a?.kind !== 'field';
  return (
    <div class="ed" data-testid="liquify-row">
      <p class="ed-note">
        {missing ? 'The strokes for this effect are missing from the file, so it does nothing. Open the workspace to paint new ones.'
          : id ? 'Your strokes are kept with the document. Open the workspace to keep editing them; Amount fades the whole distortion.'
          : 'No strokes yet. Open the workspace to push, bloat or twirl parts of this layer.'}
      </p>
      <div class="ed-row">
        <button type="button" class="btn small" data-testid="liquify-open" onClick={() => openLiquify(tab, nodeId, effect.id)}
          {...tip('Edit in Liquify', 'Opens the full-screen workspace on this layer with these strokes')}>Edit in Liquify...</button>
      </div>
    </div>
  );
}

registerEditor('liquify', { component: LiquifyRow });
