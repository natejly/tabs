import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { mergeRoutes } from './merge.js'
import { sessionRoutes } from './routes.sessions.js'

export function codeRoutes(app: Hono, ctx: Ctx): void {
  sessionRoutes(app, ctx)
  mergeRoutes(app, ctx)
}
