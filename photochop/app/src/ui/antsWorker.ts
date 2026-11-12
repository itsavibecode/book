// Builds marching-ants outlines for big masks off the main thread.
import { computeOutline } from './outline';

self.onmessage = (e: MessageEvent<{ id: number; w: number; h: number; data: Uint8Array }>) => {
  const { id, w, h, data } = e.data;
  const r = computeOutline(w, h, data);
  (self as unknown as Worker).postMessage({ id, ...r }, [r.seg.buffer]);
};
