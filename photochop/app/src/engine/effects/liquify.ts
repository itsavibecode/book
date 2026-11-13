// Liquify displacement field. OWNED BY THE FILTERS AGENT, who replaces the stub. The field is an
// Asset of kind 'field' (w x h cells, 2 floats each: the source offset in document px), stored
// with putAsset and referenced by the 'liquify' filter through an { asset: id } param; the filter
// reads it as an aux { kind: 'asset' } input (a FieldImg on the CPU, an RG32F texture on GL).
import type { DocumentLike, LiquifyLike } from '../contract';
import type { Asset, NodeId } from '../types';

export function createLiquify(_doc: DocumentLike, _nodeId: NodeId, _existing?: Asset): LiquifyLike {
  throw new Error('0.3.0 stub: createLiquify');
}
