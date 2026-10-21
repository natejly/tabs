import { z } from 'zod'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { injected, opened } from '../manifest.js'
import { attachments, claim, content, expire, sweep } from './attach.js'
import { createFile, deleteFile, fileMeta, fileRoutes, files, FILES_GUIDE, fileTools, filesContext, inlinedFiles, migrateFiles, saveFile } from './tools.js'
import { uploadRoutes } from './upload.js'

const guard = <T>(fn: () => T): T => { try { return fn() } catch (e) { throw new HttpError(400, (e as Error).message) } }

const plugin: PluginManifest = {
  id: 'files',
  name: 'Files',
  icon: 'file',
  version: '1.0.0',
  description: 'Text, PDF, Word, Excel and image files a Bot always knows about; it edits the text ones',
  tools: fileTools,
  hot: ['file_read', 'file_edit'],
  outbound: [],
  defaultEnabled: true,
  collections: ['files', 'file_versions', 'attachments'],
  guide: FILES_GUIDE,
  context: (ctx, agent, has) => (has('file_read') ? filesContext(ctx, agent) : undefined),
  contextInfo: () => ({ label: 'Files inlined', group: 'files' }),
  injected: (ctx, agent, has) => (has('file_read') ? inlinedFiles(ctx, agent).map((f) => injected('files', 'file', f.id, f.name)) : []),
  opened: (ctx, _agent, tool, i) => (tool === 'file_read' || tool === 'file_edit' ? [opened('files', 'file', String(i.id), files(ctx).get(String(i.id))?.name ?? String(i.id))] : []),
  index: (ctx, agent) => files(ctx).list(agent.id).map((f) => ({ kind: 'file', id: f.id, title: f.name, text: f.kind === 'image' ? '' : f.text, updatedAt: f.updatedAt, ...(f.source ? { untrusted: { source: f.source } } : {}) })),
  migrate: migrateFiles,
  claimAttachments: claim,
  attachments: content,
  onAgentDelete: (ctx, id) => {
    for (const f of files(ctx).list(id)) deleteFile(ctx, f.id)
    attachments(ctx).delByAgent(id)
    sweep(ctx)
  },
  start: (ctx) => {
    expire(ctx)
    const t = setInterval(() => expire(ctx), 3_600_000)
    t.unref()
    return () => clearInterval(t)
  },
  purgeSource: (ctx, src) => {
    let n = 0
    for (const f of files(ctx).list()) if (f.source === src) n += deleteFile(ctx, f.id) ? 1 : 0
    return n
  },
  routes: (app, ctx) => {
    const file = (id: string) => files(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such file') })()
    app.get('/api/files', (c) => c.json(files(ctx).list(c.req.query('agentId') || undefined).map(fileMeta).sort((a, b) => b.updatedAt - a.updatedAt)))
    app.post('/api/files', async (c) => {
      const { agentId, name, text } = z.object({ agentId: z.string(), name: z.string(), text: z.string() }).parse(await c.req.json())
      if (!ctx.agents.get(agentId)) throw new HttpError(404, 'No such Bot')
      return c.json(guard(() => createFile(ctx, agentId, name, text, 'owner')))
    })
    app.get('/api/files/:id', (c) => c.json(file(c.req.param('id'))))
    app.put('/api/files/:id', async (c) => {
      const { baseVersion, text } = z.object({ baseVersion: z.number(), text: z.string() }).parse(await c.req.json())
      const next = guard(() => saveFile(ctx, file(c.req.param('id')), baseVersion, text))
      if (!next) throw new HttpError(409, 'Changed since you opened it. Reload.')
      return c.json(next)
    })
    uploadRoutes(app, ctx)
    fileRoutes(app, ctx, '/api/files')
  },
}
export default plugin
