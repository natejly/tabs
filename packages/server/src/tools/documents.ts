import type { LibraryDocument } from '@grokbot/protocol'
import { readRange, RANGE_PROPS } from './range.js'
import { changeField, unavailable } from '../plugins/files/change.js'
import { uid } from '../util.js'
import { S, str, type ToolDef } from './types.js'

export const documentTools: ToolDef[] = [
  {
    name: 'write_document',
    description:
      "Save a document (report, notes, a small web page) to the owner's Library and show them a link card. Pass documentId to revise a document you wrote earlier. Use for deliverables longer than a chat reply.",
    properties: {
      title: S('Document title'),
      format: { type: 'string', enum: ['markdown', 'html'], description: 'markdown, or a self-contained html page' },
      content: S('Full document content'),
      documentId: S('Id of an existing document to replace'),
    },
    required: ['title', 'format', 'content'],
    summary: (i) => `Write document "${i.title}"`,
    async present(ctx, i) {
      const content = String(i.content ?? '')
      if (typeof i.documentId !== 'string') return { title: `Save document ${String(i.title)}?`, fields: [changeField('', content)] }
      const prev = ctx.store<LibraryDocument>('documents').get(i.documentId)
      if (!prev) return unavailable('document', i.documentId, 'no such document')
      return { title: `Replace document ${prev.title}?`, fields: [...(i.title !== prev.title ? [{ label: 'New title', value: String(i.title) }] : []), changeField(prev.content, content)] }
    },
    async run(i, c) {
      const format = i.format === 'html' ? 'html' : 'markdown'
      const title = str(i.title, 'title')
      const content = str(i.content, 'content')
      const prev = typeof i.documentId === 'string' ? c.ctx.store<LibraryDocument>('documents').get(i.documentId) : undefined
      const now = Date.now()
      const source = [...c.turn.sources][0] ?? prev?.source
      const doc = c.ctx.store<LibraryDocument>('documents').put({ id: prev?.id ?? uid(), title, format, content, createdAt: prev?.createdAt ?? now, updatedAt: now, ...(source ? { source } : {}) })
      if (!prev) c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'document', documentId: doc.id, title }, c.t.author)
      return `${prev ? 'Updated' : 'Saved'} document ${doc.id}`
    },
  },
  {
    name: 'document_read',
    description: "Read a document from the owner's Library (its id is in the context index or the document card). Optional from/to (1-based inclusive lines) or heading read just that part.",
    properties: { id: S('Document id'), ...RANGE_PROPS },
    required: ['id'],
    when: (ctx, agent) => ctx.settings.contextFor(agent).contextIndex, // flag off: the tool list is unchanged
    summary: (i) => `Read document ${i.id}`,
    async run(i, c) {
      const d = c.ctx.store<LibraryDocument>('documents').get(str(i.id, 'id'))
      if (!d) throw new Error('No such document')
      if (d.source) (c.turn.tainted = true, c.turn.sources.add(d.source))
      const r = readRange(d.content, i)
      return `${d.title} (${d.format})${r.note ? ` (${r.note})` : ''}\n${r.body}`
    },
  },
]
