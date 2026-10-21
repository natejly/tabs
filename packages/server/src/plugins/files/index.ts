import { z } from 'zod'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { sectionFor } from '../sections/store.js'
import { bytes, canTouch, createFile, deleteFile, fileRoutes, files, FILES_GUIDE, fileTools, filesContext, migrateFiles, saveFile } from './tools.js'

const guard = <T>(fn: () => T): T => { try { return fn() } catch (e) { throw new HttpError(400, (e as Error).message) } }

const plugin: PluginManifest = {
  id: 'files',
  name: 'Files',
  icon: 'file',
  version: '1.0.0',
  description: 'Text files attached to a Bot that it always knows about and edits with you',
  tools: fileTools,
  hot: ['file_read', 'file_edit'],
  outbound: [],
  defaultEnabled: true,
  collections: ['files', 'file_versions'],
  guide: FILES_GUIDE,
  context: (ctx, agent, has, chat) => (has('file_read') ? filesContext(ctx, agent.id, sectionFor(ctx, agent, chat)?.id) : undefined),
  migrate: migrateFiles,
  viewing: (ctx, agent, r) => {
    const f = r.kind === 'file' ? files(ctx).get(r.id) : undefined
    return f && canTouch(f, { own: agent.id, section: sectionFor(ctx, agent)?.id }) ? `owner is viewing file ${JSON.stringify(f.name)} (${f.id}) v${f.version}` : undefined
  },
  onAgentDelete: (ctx, id) => { for (const f of files(ctx).list(id)) deleteFile(ctx, f.id) },
  purgeSource: (ctx, src) => {
    let n = 0
    for (const f of files(ctx).list()) if (f.source === src) n += deleteFile(ctx, f.id) ? 1 : 0
    return n
  },
  routes: (app, ctx) => {
    const file = (id: string) => files(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such file') })()
    app.get('/api/files', (c) => c.json(files(ctx).list(c.req.query('agentId') || undefined).map(({ text: _t, ...m }) => ({ ...m, size: bytes({ ...m, text: _t }) })).sort((a, b) => b.updatedAt - a.updatedAt)))
    app.post('/api/files', async (c) => {
      const { agentId, name, text, ownerKind } = z.object({ agentId: z.string(), name: z.string(), text: z.string(), ownerKind: z.literal('section').optional() }).parse(await c.req.json())
      if (ownerKind ? !ctx.store('sections').get(agentId) : !ctx.agents.get(agentId)) throw new HttpError(404, ownerKind ? 'No such section' : 'No such Bot')
      return c.json(guard(() => createFile(ctx, agentId, name, text, 'owner', undefined, ownerKind)))
    })
    app.get('/api/files/:id', (c) => c.json(file(c.req.param('id'))))
    app.put('/api/files/:id', async (c) => {
      const { baseVersion, text } = z.object({ baseVersion: z.number(), text: z.string() }).parse(await c.req.json())
      const next = guard(() => saveFile(ctx, file(c.req.param('id')), baseVersion, text))
      if (!next) throw new HttpError(409, 'Changed since you opened it. Reload.')
      return c.json(next)
    })
    fileRoutes(app, ctx, '/api/files')
  },
}
export default plugin
