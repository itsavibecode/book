// Compact only: while a polygonal or magnetic lasso path is being built, a floating row of chips
// over the canvas (above the context pill) gives the phone user a visible way to finish it.
// On desktop the same actions live in the context bar.
import { compact, toolId } from '@/app/state';
import { cancelLasso, closeLasso, lassoPoints, undoLassoPoint } from '@/tools/lasso';
import { Button } from '../primitives/controls';

export function LassoChips() {
  const id = toolId.value;
  const n = lassoPoints.value;
  if (!compact.value || (id !== 'lassoPoly' && id !== 'lassoMagnetic') || n === 0) return null;
  return (
    <div class="lasso-chips" role="group" aria-label="Finish the lasso" data-testid="lasso-chips">
      <Button onClick={() => cancelLasso(id)} data-testid="lasso-chip-cancel">Cancel</Button>
      <Button onClick={() => undoLassoPoint(id)} data-testid="lasso-chip-undo">Undo point</Button>
      <Button variant="primary" onClick={() => closeLasso(id)} disabled={n < 3} data-testid="lasso-chip-close">Close</Button>
    </div>
  );
}
