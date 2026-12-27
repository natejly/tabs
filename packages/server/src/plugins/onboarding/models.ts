import { DEFAULT_MODEL, type ProviderInfo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { allProviders, firstUsableModel } from '../../providers/keys.js'
import { newestOfFamily } from '../../providers/models.js'
import { readFlag } from '../chatgpt/session.js'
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

/** The plan's list lacks the default model: the newest Opus it has, else undefined (the default stays). The built-in models are always in that list (claude-plan/models.ts), so an older Claude Code keeps the default: it passes that id on without naming it. */
const olderClaude = (ctx: Ctx): string | undefined => {
  const ids = routes(ctx).find((p) => p.id === 'claude-cli' && p.connected)?.models.map((m) => m.id) ?? []
  if (!ids.length || ids.includes(DEFAULT_MODEL)) return undefined
  const bare = ids.map((id) => id.slice('claude-cli:'.length))
  const opus = bare.find((id) => id.startsWith('claude-opus-') && newestOfFamily(id, bare))
  return opus && `claude-cli:${opus}`
}
/** The read-time model for the default: the first connected route's model while the Claude plan is off, the newest Opus an older Claude Code knows while it is on, else undefined (the default stays). */
export const routeModel = (ctx: Ctx): string | undefined => (planConfig(ctx).enabled ? olderClaude(ctx) : firstUsableModel(routes(ctx)))
