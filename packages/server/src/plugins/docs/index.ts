import { documentTools } from '../../tools/documents.js'
import type { PluginManifest } from '../types.js'

/** Phase 2 (V3 section D) replaces the Library tool here with doc_create / doc_read / doc_edit / ...; the id and folder stay. */
const docs: PluginManifest = {
  id: 'docs',
  name: 'Docs',
  icon: 'file-text',
  version: '1.0.0',
  description: 'Write documents and reports the owner can open',
  tools: documentTools,
  hot: [],
  outbound: [],
  defaultEnabled: true,
}
export default docs
