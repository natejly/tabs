import { log } from '../../log.js';
import type { BotFile, LibraryDocument } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { canvases, writeVersion } from '../canvas/tools.js'
import { files, freePath, writeFile } from '../files/tools.js'
import { documentTools, fileName } from '../../tools/documents.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { opened } from '../manifest.js'

/**
 * Every boot, idempotent: legacy Library documents become the authoring Bot's files (markdown) or canvases (html),
 * keeping their id so links keep working, and their transcript cards are rewritten to artifact cards.
 * The authoring Bot is the one whose transcript holds the card; no card means the main Bot.
 */
export function migrateDocuments(ctx: Ctx): void {
  const docs = ctx.store<LibraryDocument>('documents')
  const cards = new Map<string, { agentId: string; entryId: string }[]>()
  for (const r of ctx.db.prepare("SELECT entry_id, agent_id, data FROM entries WHERE kind='document'").all() as { entry_id: string; agent_id: string; data: string }[]) {
    const id = (JSON.parse(r.data) as { body: { documentId: string } }).body.documentId
    cards.set(id, [...(cards.get(id) ?? []), { agentId: r.agent_id, entryId: r.entry_id }])
  }
  for (const d of docs.list()) {
    try {
      const os = cards.get(d.id) ?? []
      // The authoring Bot: the first card's transcript if that Bot still exists; else (deleted Bot, crew thread, no card) the main Bot.
      const agentId = os.find((o) => ctx.agents.get(o.agentId)?.kind === 'bot')?.agentId ?? ctx.agents.ensureMain().id
      const base = { id: d.id, agentId, version: 0, createdAt: d.createdAt, updatedAt: d.updatedAt, ...(d.source ? { source: d.source } : {}) }
      // A crash after the write but before the delete leaves both: reuse what was written (never write twice, never clobber later edits).
      const made = d.format === 'html'
        ? (() => { const cv = canvases(ctx).get(d.id) ?? writeVersion(ctx, { ...base, title: d.title, html: d.content }, 'agent'); return { type: 'canvas' as const, id: cv.id, title: cv.title, version: cv.version } })()
        : (() => { const f = files(ctx).get(d.id) ?? writeFile(ctx, { ...base, name: freePath(ctx, agentId, fileName(d.title)), kind: 'md', text: d.content } as BotFile, 'agent'); return { type: 'file' as const, id: f.id, title: f.name, version: f.version } })()
      for (const o of os) ctx.tx.update(o.entryId, { kind: 'artifact', ...made } as never)
      docs.del(d.id) // last: until here the legacy document is still the source of truth
    } catch (e) {
      log.error('docs', `[docs] could not migrate document ${d.id}, left as it was: ${(e as Error).message}`) // one bad document (too large, say) must not block the rest
    }
  }
}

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
  partOfCore: true,
  collections: ['documents'],
  settings: { fields: [{ key: 'docDiffs', kind: 'toggle', label: 'Show document diffs', default: true, legacy: 'docDiffs' }] }, // docs owns document versions
  migrate: migrateDocuments,
  guide: `- write_document: write longer deliverables (reports, notes, pages). Markdown becomes one of your files, tsx a canvas; the owner opens it beside the chat and edits it with you using file_edit / canvas_edit. For dashboards, trackers, live views or any interactive/visual page use format "tsx" (a canvas), never markdown. Files you make in your computer reach the owner with deliver.`,
  opened: (ctx, _a, tool, i) => (tool === 'document_read' ? [opened('docs', 'doc', String(i.id), ctx.store<LibraryDocument>('documents').get(String(i.id))?.title ?? String(i.id))] : []),
  /** Documents migration could not move (it logs and leaves them): still the owner's, so still listed. */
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
