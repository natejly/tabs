import type { BotFile, LibraryDocument } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { writeVersion } from '../canvas/tools.js'
import { writeFile } from '../files/tools.js'
import { documentTools, fileName } from '../../tools/documents.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'

/**
 * Every boot, idempotent: legacy Library documents become the authoring Bot's files (markdown) or canvases (html),
 * keeping their id so links keep working, and their transcript cards are rewritten to artifact cards.
 * The authoring Bot is the one whose transcript holds the card; no card means the main Bot.
 */
export function migrateDocuments(ctx: Ctx): void {
  const docs = ctx.store<LibraryDocument>('documents')
  const owners = new Map<string, { agentId: string; entryId: string }>()
  for (const r of ctx.db.prepare("SELECT entry_id, agent_id, data FROM entries WHERE kind='document'").all() as { entry_id: string; agent_id: string; data: string }[])
    owners.set((JSON.parse(r.data) as { body: { documentId: string } }).body.documentId, { agentId: r.agent_id, entryId: r.entry_id })
  for (const d of docs.list()) {
    const o = owners.get(d.id)
    const agentId = o && ctx.agents.get(o.agentId)?.kind === 'bot' ? o.agentId : ctx.agents.ensureMain().id
    const base = { id: d.id, agentId, version: 0, createdAt: d.createdAt, updatedAt: d.updatedAt, ...(d.source ? { source: d.source } : {}) }
    const made = d.format === 'html'
      ? (() => { const cv = writeVersion(ctx, { ...base, title: d.title, html: d.content }, 'agent'); return { type: 'canvas' as const, id: cv.id, title: cv.title, version: cv.version } })()
      : (() => { const f = writeFile(ctx, { ...base, name: fileName(d.title), kind: 'md', text: d.content } as BotFile, 'agent'); return { type: 'file' as const, id: f.id, title: f.name, version: f.version } })()
    if (o) ctx.tx.update(o.entryId, { kind: 'artifact', ...made } as never)
    docs.del(d.id)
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
  collections: ['documents'],
  migrate: migrateDocuments,
  guide: `- write_document: write longer deliverables (reports, notes, pages). Markdown becomes one of your files, html a canvas; the owner opens it beside the chat and edits it with you using file_edit / canvas_edit.`,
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
