import { canvases, writeVersion } from '../plugins/canvas/tools.js'
import { createFile, files, writeFile } from '../plugins/files/tools.js'
import { uid } from '../util.js'
import { S, str, type ToolDef } from './types.js'

/** Drop path separators and control chars; the files plugin wants a name ending in an allowed extension. */
export const fileName = (title: string) => `${title.replace(/[\\/\u0000-\u001f]+/g, ' ').trim().slice(0, 150) || 'Untitled'}.md`

export const documentTools: ToolDef[] = [
  {
    name: 'write_document',
    description:
      "Write a document (report, notes, a small web page). Markdown becomes one of your Bot files; html becomes a canvas. Either opens beside the chat and the owner can edit it with you. Pass documentId (the file or canvas id) to replace one you wrote earlier. Use for deliverables longer than a chat reply.",
    properties: {
      title: S('Document title'),
      format: { type: 'string', enum: ['markdown', 'html'], description: 'markdown, or a self-contained html page' },
      content: S('Full document content'),
      documentId: S('Id of an existing file or canvas to replace'),
    },
    required: ['title', 'format', 'content'],
    summary: (i) => `Write document "${i.title}"`,
    async run(i, c) {
      const title = str(i.title, 'title'), content = str(i.content, 'content')
      const source = [...c.turn.sources][0]
      const agentId = c.t.agent.id
      const prevId = typeof i.documentId === 'string' ? i.documentId : undefined
      const card = (type: 'file' | 'canvas', id: string, t: string, version: number) => c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'artifact', type, id, title: t, version }, c.t.author)
      if (i.format === 'html') {
        const prev = prevId ? canvases(c.ctx).get(prevId) : undefined
        const now = Date.now()
        const src = source ?? prev?.source
        const cv = writeVersion(c.ctx, { ...(prev?.agentId === agentId ? prev : { id: uid(), agentId, version: 0, createdAt: now }), title, html: content, updatedAt: now, ...(src ? { source: src } : {}) }, 'agent')
        card('canvas', cv.id, cv.title, cv.version)
        return `${prev ? 'Updated' : 'Saved'} document ${cv.id} (canvas, version ${cv.version})`
      }
      const found = prevId ? files(c.ctx).get(prevId) : undefined
      const prev = found && !found.ownerKind && !found.blobId && found.kind === 'md' ? found : undefined // never overwrite a section file, an upload or a non-markdown file
      const f = prev?.agentId === agentId
        ? writeFile(c.ctx, { ...prev, name: fileName(title), text: content, ...((source ?? prev.source) ? { source: source ?? prev.source } : {}) }, 'agent')
        : createFile(c.ctx, agentId, fileName(title), content, 'agent', source)
      card('file', f.id, f.name, f.version)
      return `${prev?.agentId === agentId ? 'Updated' : 'Saved'} document ${f.id} (file, version ${f.version})`
    },
  },
]
