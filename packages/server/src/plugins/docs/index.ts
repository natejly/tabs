import type { LibraryDocument } from '@grokbot/protocol'
import { documentTools } from '../../tools/documents.js'
import { HttpError } from '../../util.js'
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
  collections: ['documents'],
  guide: `- write_document: save a written report or page to the owner's Library. Text you want to keep working on (notes, csv, json) goes in Bot files with file_create; files you make in your computer reach the owner with deliver.`,
  library: (ctx) => ctx.store<LibraryDocument>('documents').list().map((d) => ({
    id: d.id, pluginId: 'docs', kind: 'doc' as const, title: d.title, mime: d.format === 'html' ? 'text/html' : 'text/markdown', size: Buffer.byteLength(d.content),
    createdAt: d.createdAt, updatedAt: d.updatedAt, author: 'bot' as const, open: { type: 'doc' as const, id: d.id }, ...(d.source ? {} : { text: d.content }),
  })),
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
