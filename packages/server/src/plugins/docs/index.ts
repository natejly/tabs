import type { LibraryDocument } from '@grokbot/protocol'
import { documentTools } from '../../tools/documents.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { opened } from '../manifest.js'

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
  collections: ['documents'],
  guide: `- write_document: save longer deliverables (reports, notes, pages) to the owner's Library.`,
  opened: (ctx, _a, tool, i) => (tool === 'document_read' ? [opened('docs', 'doc', String(i.id), ctx.store<LibraryDocument>('documents').get(String(i.id))?.title ?? String(i.id))] : []),
  index: (ctx) => ctx.store<LibraryDocument>('documents').list().map((d) => ({ kind: 'doc', id: d.id, title: d.title, text: d.content, updatedAt: d.updatedAt, ...(d.source ? { untrusted: { source: d.source } } : {}) })),
  purgeSource: (ctx, src) => {
    const docs = ctx.store<LibraryDocument>('documents')
    let n = 0
    for (const d of docs.list()) if (d.source === src) n += docs.del(d.id) ? 1 : 0
    return n
  },
  routes: (app, ctx) => {
    const docs = ctx.store<LibraryDocument>('documents')
    app.get('/api/documents', (c) => c.json(docs.list()))
    app.get('/api/documents/:id', (c) => {
      const d = docs.get(c.req.param('id'))
      if (!d) throw new HttpError(404, 'No such document')
      return c.json(d)
    })
    app.delete('/api/documents/:id', (c) => {
      if (!docs.del(c.req.param('id'))) throw new HttpError(404, 'No such document')
      return c.json({ ok: true })
    })
  },
}
export default docs
