import { z } from 'zod'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { canvases, canvasTools, CANVAS_GUIDE, deleteCanvas, migrateCanvas, restoreVersion, versions } from './tools.js'

const canvas: PluginManifest = {
  id: 'canvas',
  name: 'Canvas',
  icon: 'layout',
  version: '1.0.0',
  description: 'Make live HTML pages the owner can open beside the chat',
  tools: canvasTools,
  hot: ['canvas_create', 'canvas_edit'],
  outbound: [],
  defaultEnabled: true,
  collections: ['canvases', 'canvas_versions'],
  guide: CANVAS_GUIDE,
  migrate: migrateCanvas,
  onAgentDelete: (ctx, id) => { for (const cv of canvases(ctx).list(id)) deleteCanvas(ctx, cv.id) },
  purgeSource: (ctx, src) => {
    let n = 0
    for (const c of canvases(ctx).list()) if (c.source === src) n += deleteCanvas(ctx, c.id) ? 1 : 0
    return n
  },
  routes: (app, ctx) => {
    const canvas = (id: string) => canvases(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such canvas') })()
    app.get('/api/canvases', (c) => c.json(canvases(ctx).list(c.req.query('agentId') || undefined).map(({ html: _h, ...m }) => m).sort((a, b) => b.updatedAt - a.updatedAt)))
    app.get('/api/canvases/:id', (c) => c.json(canvas(c.req.param('id'))))
    app.get('/api/canvases/:id/versions', (c) =>
      c.json(versions(ctx).list(canvas(c.req.param('id')).id).map((v) => ({ version: v.version, createdAt: v.createdAt, author: v.author, title: v.title })).reverse()))
    app.get('/api/canvases/:id/versions/:v', (c) => {
      const v = versions(ctx).get(`${canvas(c.req.param('id')).id}:${c.req.param('v')}`)
      if (!v) throw new HttpError(404, 'No such version')
      return c.json({ version: v.version, html: v.html, title: v.title })
    })
    app.post('/api/canvases/:id/restore', async (c) => {
      const { version } = z.object({ version: z.number() }).parse(await c.req.json())
      const id = canvas(c.req.param('id')).id
      if (!versions(ctx).get(`${id}:${version}`)) throw new HttpError(404, 'No such version')
      return c.json(restoreVersion(ctx, id, version))
    })
    app.delete('/api/canvases/:id', (c) => {
      if (!deleteCanvas(ctx, c.req.param('id'))) throw new HttpError(404, 'No such canvas')
      return c.json({ ok: true })
    })
  },
}
export default canvas
