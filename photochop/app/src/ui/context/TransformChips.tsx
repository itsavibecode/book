// Compact only: while a transform, crop or perspective crop is open, a floating row over the
// canvas (above the context pill) gives the phone user Cancel and Apply with 44 px targets.
// On desktop the same buttons live in the context bar.
import { applyFreeTransform, cancelFreeTransform, freeTx } from '@/app/freeTransform';
import { compact, toolId } from '@/app/state';
import { applyCrop, cropSession, isCropChanged, resetCrop } from '@/tools/crop';
import { applyPerspectiveCrop, perspSession, resetPerspective } from '@/tools/perspectiveCrop';
import { Button } from '../primitives/controls';

export function TransformChips() {
  const ft = freeTx.value;
  const id = toolId.value;
  void cropSession.value; void perspSession.value;
  if (!compact.value) return null;
  let cancel: (() => void) | null = null, apply: (() => void) | null = null, label = '';
  if (ft) { cancel = cancelFreeTransform; apply = applyFreeTransform; label = ft.warp ? 'Finish the warp' : 'Finish the transform'; }
  else if (id === 'crop' && isCropChanged()) { cancel = resetCrop; apply = applyCrop; label = 'Finish the crop'; }
  else if (id === 'perspectiveCrop' && perspSession.value) { cancel = resetPerspective; apply = () => { void applyPerspectiveCrop(); }; label = 'Finish the perspective crop'; }
  if (!cancel || !apply) return null;
  return (
    <div class="lasso-chips tx-chips" role="group" aria-label={label} data-testid="tx-chips">
      <Button onClick={cancel} data-testid="tx-chip-cancel">{ft ? 'Cancel' : 'Reset'}</Button>
      <Button variant="primary" onClick={apply} data-testid="tx-chip-apply">Apply</Button>
    </div>
  );
}
