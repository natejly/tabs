import { DEFAULT_MODEL, type ProviderInfo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { allProviders, firstUsableModel } from '../../providers/keys.js'
import { newestOfFamily } from '../../providers/models.js'
import { readFlag } from '../chatgpt/session.js'
import { namedModels } from '../claude-plan/models.js'
import { planConfig } from '../claude-plan/status.js'

/** The last `allProviders` answer per data root, so the sync readers (Health, onboarding, the settings model fallback) can ask "is any route connected" without I/O. */
const cache = new Map<string, ProviderInfo[]>()
const keyOf = (ctx: Ctx): string => ctx.cfg.dataRoot

/** Refresh the cache from the live provider list. Never throws. */
export async function refreshRoutes(ctx: Ctx, f?: typeof fetch): Promise<void> {
  try { cache.set(keyOf(ctx), await allProviders(ctx, f)) } catch { /* keep the last answer */ }
}
/** Replace the cache (tests and callers that already hold a list). */
export const setRoutes = (ctx: Ctx, list: ProviderInfo[] | undefined): void => { if (list) cache.set(keyOf(ctx), list); else cache.delete(keyOf(ctx)) }
const routes = (ctx: Ctx): ProviderInfo[] => cache.get(keyOf(ctx)) ?? []

/** Names of the routes that are connected right now, for the Health text. Claude plan is separate (it has a switch). */
export const connectedRoutes = (ctx: Ctx): string[] => routes(ctx).filter((p) => p.connected && p.id !== 'claude-cli').map((p) => p.name)

/** Is there any working route to a model: the Claude plan, a shared ChatGPT sign-in, a local server, Cursor or Grok. Onboarding and health agree on it. */
export const hasModelRoute = (ctx: Ctx): boolean => {
  const flag = readFlag(ctx)
  return (flag.status === 'connected' && flag.sharing) || planConfig(ctx).enabled || routes(ctx).some((p) => p.connected)
}

/** The newest Opus Claude Code names, when that is older than the default: it would run the default with fallback limits. Else undefined (the default stays, also when Claude Code is ahead of it). Not read from the routes: those list the built-in models too. */
const olderClaude = (ctx: Ctx): string | undefined => {
  const ids = namedModels(ctx)
  const own = [DEFAULT_MODEL.slice('claude-cli:'.length)]
  const older = ids.find((id) => newestOfFamily(id, ids) && !newestOfFamily(id, own))
  return older && `claude-cli:${older}`
}
/** The read-time model for the default: the first connected route's model while the Claude plan is off, the newest Opus an older Claude Code knows while it is on, else undefined (the default stays). */
export const routeModel = (ctx: Ctx): string | undefined => (planConfig(ctx).enabled ? olderClaude(ctx) : firstUsableModel(routes(ctx)))
