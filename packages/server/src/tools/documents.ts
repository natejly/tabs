import type { LibraryDocument } from '@grokbot/protocol'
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
]
