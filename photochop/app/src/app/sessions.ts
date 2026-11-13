// On-canvas sessions (free transform, crop, perspective crop) change the document outside the
// history until they apply. Undo and redo must close them first, or the history would step
// underneath a half-finished edit. Each session registers its cancel here.
const active = new Map<string, () => void>();

export function sessionStarted(id: string, cancel: () => void): void { active.set(id, cancel); }
export function sessionEnded(id: string): void { active.delete(id); }

/** Cancels every open session. Returns true when one was open (Undo then does nothing else). */
export function endSessions(): boolean {
  if (!active.size) return false;
  for (const cancel of Array.from(active.values())) { try { cancel(); } catch { /* best effort */ } }
  active.clear();
  return true;
}
