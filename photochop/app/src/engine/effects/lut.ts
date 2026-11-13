// .cube LUT import. OWNED BY THE ADJUST AGENT, who replaces the stub. The result is an Asset of
// kind 'lut' (size^3 RGB float triples, red fastest, 0..1); a 1D .cube becomes a 3D LUT of the
// same curve. The Colour lookup effect references it with an { asset: id } param and reads it
// through an aux { kind: 'asset' } input (a Lut3 on the CPU, a 3D texture on GL; both sample
// trilinearly with the same maths, see img.ts lut3 and passes.ts).
import type { Asset } from '../types';

export function parseCubeLut(_text: string, _name: string): Asset {
  throw new Error('0.3.0 stub: parseCubeLut');
}
