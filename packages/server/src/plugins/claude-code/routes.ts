import type { Hono, MiddlewareHandler } from 'hono'
import type { Ctx } from '../../ctx.js'
import { gitRoutes } from './routes.git.js'
import { checkpointRoutes } from './routes.checkpoints.js'
import { sessionRoutes } from './routes.sessions.js'
import { ownerStartRoutes } from './ownerstart.js'
import { termRoutes } from './termroutes.js'

export function codeRoutes(app: Hono, ctx: Ctx): void {
  const guard: MiddlewareHandler = async (c, next) => ctx.plugins.isOff('claude-code') ? c.json({ error: 'off', message: 'Claude Code is off. Turn it on from the Apps page' }, 404) : next()
  app.use('/api/claude-code', guard)
  app.use('/api/claude-code/*', guard)
  sessionRoutes(app, ctx)
  ownerStartRoutes(app, ctx)
  checkpointRoutes(app, ctx)
  gitRoutes(app, ctx)
  termRoutes(app, ctx)
}
