import { SETTINGS_PATHS } from '@tabs/protocol'
import type { Hono, MiddlewareHandler } from 'hono'
import type { Ctx } from '../../ctx.js'
import { attachRoutes } from './routes.attach.js'
import { detailsRoutes } from './routes.details.js'
import { gitRoutes } from './routes.git.js'
import { multiRepoRoutes } from './routes.multirepo.js'
import { checkpointRoutes } from './routes.checkpoints.js'
import { clearRoutes } from './clearctx.js'
import { threadCliRoutes } from './threadcli.js'
import { rewindRoutes } from './rewind.js'
import { handoffRoutes } from './routes.handoff.js'
import { sideRoutes } from './routes.side.js'
import { profileRoutes } from './routes.profiles.js'
import { importRoutes } from './routes.import.js'
import { groupRoutes } from './routes.groups.js'
import { planRoutes } from './routes.plan.js'
import { reviewRoutes } from './routes.review.js'
import { scratchRoutes } from './routes.scratch.js'
import { addProjectRoutes } from './routes.addproject.js'
import { sessionRoutes } from './routes.sessions.js'
import { ownerStartRoutes } from './ownerstart.js'
import { denyNonOwner } from '../../auth.js'
import { setupRoutes } from './wtsetup.js'
import { cleanupRoutes } from './wtcleanup.js'
import { startEnginesRoutes } from './startengines.js'
import { commandRoutes } from './commands.js'
import { termRoutes } from './termroutes.js'
import { viewRoutes } from './viewroutes.js'
import { machineRoutes } from './routes.machines.js'
import { outsideRoutes } from './outside.js'
import { claudeRoutes } from './routes.claude.js'
import { peerRoutes } from './routes.peers.js'
import { prRoutes } from './routes.prs.js'
import { issueLinkRoutes } from './routes.issues.js'
import { layoutRoutes } from './wtlayout.js'
import { projectDefaultsRoutes } from './routes.projectdefaults.js'
import { placementRoutes } from './place.js'
import { permissionDefaultRoutes } from './routes.permdefault.js'
import { codeAppRoutes } from './routes.mcpapps.js'

export function codeRoutes(app: Hono, ctx: Ctx): void {
  const guard: MiddlewareHandler = async (c, next) => ctx.plugins.isOff('claude-code') ? c.json({ error: 'off', message: `Claude Code is off. Turn it on from ${SETTINGS_PATHS.connections}` }, 404) : next()
  app.use('/api/claude-code', guard)
  app.use('/api/claude-code/*', guard)
  peerRoutes(app, ctx) // very first: a session another server owns never reaches the handlers below
  machineRoutes(app, ctx) // then: its session guard must see a request before any handler
  viewRoutes(app, ctx) // before sessionRoutes: it wraps the session delete to close its terminals
  prRoutes(app, ctx)
  issueLinkRoutes(app, ctx)
  projectDefaultsRoutes(app, ctx)
  permissionDefaultRoutes(app, ctx)
  placementRoutes(app, ctx)
  layoutRoutes(app, ctx)
  sessionRoutes(app, ctx)
  ownerStartRoutes(app, ctx)
  setupRoutes(app, ctx, denyNonOwner)
  cleanupRoutes(app, ctx, denyNonOwner)
  startEnginesRoutes(app, ctx)
  commandRoutes(app, ctx)
  attachRoutes(app, ctx)
  importRoutes(app, ctx)
  groupRoutes(app, ctx)
  checkpointRoutes(app, ctx)
  rewindRoutes(app, ctx)
  clearRoutes(app, ctx)
  threadCliRoutes(app, ctx)
  handoffRoutes(app, ctx)
  sideRoutes(app, ctx)
  planRoutes(app, ctx)
  profileRoutes(app, ctx)
  gitRoutes(app, ctx)
  multiRepoRoutes(app, ctx)
  detailsRoutes(app, ctx)
  reviewRoutes(app, ctx)
  scratchRoutes(app, ctx)
  addProjectRoutes(app, ctx)
  termRoutes(app, ctx)
  outsideRoutes(app, ctx)
  claudeRoutes(app, ctx)
  codeAppRoutes(app, ctx)
}
