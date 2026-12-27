import { SETTINGS_PATHS } from '@boathouse/protocol'
import { compileCanvas } from '../plugins/canvas/compile.js'
import { canvases, SELF_REVIEW, writeVersion } from '../plugins/canvas/tools.js'
import { createFile, files, freePath, writeFile } from '../plugins/files/tools.js'
import { readRange, RANGE_PROPS, READ_LESS } from './range.js'
import { changeField, unavailable } from '../plugins/files/change.js'
import type { LibraryDocument } from '@boathouse/protocol'
import { uid } from '../util.js'
import { S, str, type ToolDef } from './types.js'

/** Drop path separators and control chars; the files plugin wants a name ending in an allowed extension. */
export const fileName = (title: string) => `${title.replace(/[\\/\u0000-\u001f]+/g, ' ').trim().replace(/^\.+/, '').slice(0, 150) || 'Untitled'}.md`

export const documentTools: ToolDef[] = [
  {
    name: 'write_document',
    description:
      "Write a document (report, notes) or a canvas (dashboard, tracker, live view, interactive page). Markdown becomes one of your Bot files; tsx becomes a canvas. For anything interactive, visual, or dashboard-like, use tsx. Either opens beside the chat and the owner can edit it with you. Pass documentId (the file or canvas id) to replace one you wrote earlier. Use for deliverables longer than a chat reply.",
    properties: {
      title: S('Document title'),
      format: { type: 'string', enum: ['markdown', 'tsx'], description: 'markdown, or a TSX canvas module (see the canvas guide)' },
      content: S('Full content. Markdown: size images ![[img.png|300]]; embed HTML with a ```html fence or ![[page.html]]; safe raw HTML only (details, kbd, sub/sup, br, img, div/span); no styles or scripts.'),
      documentId: S('Id of an existing file or canvas to replace'),
    },
    required: ['title', 'format', 'content'],
    summary: (i) => `Write document "${i.title}"`,
    async present(ctx, i, o) {
      const content = String(i.content ?? '')
      const id = typeof i.documentId === 'string' ? i.documentId : undefined
      if (!id) return { title: `Save document ${String(i.title)}?`, fields: [changeField('', content)] }
      const prev = i.format === 'tsx' ? canvases(ctx).get(id) : files(ctx).get(id)
      if (!prev || prev.agentId !== o.agent.id) return unavailable('document', id, 'no such document')
      const old = 'html' in prev ? prev.html : prev.text
      return { title: `Replace document ${String('title' in prev ? prev.title : prev.name)}?`, fields: [changeField(old, content)] }
    },
    async run(i, c) {
      const title = str(i.title, 'title'), content = str(i.content, 'content')
      const source = [...c.turn.sources][0]
      const agentId = c.t.agent.id
      const prevId = typeof i.documentId === 'string' ? i.documentId : undefined
      const card = (type: 'file' | 'canvas', id: string, t: string, version: number) => c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'artifact', type, id, title: t, version }, c.t.author)
      if (i.format === 'html') throw new Error('html canvases are no longer written; use format "tsx" (a TSX canvas module) or "markdown"')
      if (i.format === 'tsx') {
        compileCanvas(content)
        const prev = prevId ? canvases(c.ctx).get(prevId) : undefined
        if (prevId && prev?.agentId !== agentId) throw new Error(`write_document failed because there is no document ${prevId} you can replace. Leave out documentId to create a new one.`)
        const now = Date.now()
        const src = source ?? prev?.source
        const cv = writeVersion(c.ctx, { ...(prev?.agentId === agentId ? prev : { id: uid(), agentId, version: 0, createdAt: now }), title, html: content, format: 'tsx', updatedAt: now, ...(src ? { source: src } : {}) }, 'agent')
        card('canvas', cv.id, cv.title, cv.version)
        return `${prev ? 'Updated' : 'Saved'} document ${cv.id} (canvas, version ${cv.version}). ${SELF_REVIEW}`
      }
      const found = prevId ? files(c.ctx).get(prevId) : undefined
      const prev = found && !found.ownerKind && !found.blobId && found.kind === 'md' ? found : undefined // never overwrite a crew file, an upload or a non-markdown file
      if (prevId && prev?.agentId !== agentId) throw new Error(`write_document failed because there is no markdown document ${prevId} you can replace. Leave out documentId to create a new one.`)
      const f = prev?.agentId === agentId
        ? writeFile(c.ctx, { ...prev, name: fileName(title), text: content, ...((source ?? prev.source) ? { source: source ?? prev.source } : {}) }, 'agent')
        : createFile(c.ctx, agentId, freePath(c.ctx, agentId, fileName(title)), content, 'agent', source)
      card('file', f.id, f.name, f.version)
      return `${prev?.agentId === agentId ? 'Updated' : 'Saved'} document ${f.id} (file, version ${f.version})`
    },
  },
  {
    name: 'document_read',
    readOnly: true,
    noCut: READ_LESS,
    description: "Read a document from the owner's Library (its id is in the context index or the document card). Optional from/to (1-based inclusive lines) or heading read just that part.",
    properties: { id: S('Document id'), ...RANGE_PROPS },
    required: ['id'],
    when: (ctx, agent) => ctx.settings.contextFor(agent).contextIndex, // flag off: the tool list is unchanged
    whenNot: 'the context index is turned off in ' + SETTINGS_PATHS.context,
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
