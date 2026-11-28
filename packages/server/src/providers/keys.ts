import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { AnyProviderId, ClaudePlanStatus, ModelInfo, ProviderId, ProviderInfo } from '@boathouse/protocol'
import { PROVIDER_IDS } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'
import { listedLocal } from '../plugins/local/index.js'
import { describeModel } from './models.js'
import { noteModels } from './registry.js'

export const NAMES: Record<ProviderId, string> = { anthropic: 'Anthropic', openai: 'ChatGPT', fireworks: 'Fireworks', local: 'Local', 'claude-cli': 'Claude plan' }
const cache = new Map<string, { models?: ModelInfo[] }>()
const cacheKey = (ctx: Ctx, p: AnyProviderId) => `${ctx.cfg.dataRoot}:${p}`
/** Filled by the Claude plan plugin when it loads: its switch and the CLI's sign-in state, from a cache (never blocks long). */
let cliProvider: (ctx: Ctx) => Promise<{ enabled: boolean; state: ClaudePlanStatus['state'] }> = async () => ({ enabled: false, state: 'not_installed' })
export const setCliProvider = (fn: typeof cliProvider): void => { cliProvider = fn }
const CLI_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
const CLI_WHY = { off: `Turn on Claude plan in ${SETTINGS_PATHS.claudePlan}`, not_installed: 'Install the claude CLI', signed_out: `Go to ${SETTINGS_PATHS.claudePlan} and choose Sign in with Claude`, expired: `Claude sign-in expired: go to ${SETTINGS_PATHS.claudePlan} and choose Sign in with Claude` }
/** Filled by the ChatGPT plugin when it loads. Empty until then. */
let planModels: (ctx: Ctx) => Promise<ModelInfo[]> = async () => []
export const setPlanModels = (fn: (ctx: Ctx) => Promise<ModelInfo[]>): void => { planModels = fn }


export async function providerInfo(ctx: Ctx, p: ProviderId, f?: typeof fetch): Promise<ProviderInfo> {
  if (p === 'local') {
    const models = (await listedLocal(ctx).catch(() => [])).map((m) => ({ ...m, pays: 'local' as const }))
    noteModels(models)
    return { id: 'local', name: 'Local', connected: models.length > 0, source: null, models }
  }
  if (p === 'claude-cli') {
    // No key and no model list call: the owner's CLI login is the only credential, so resolveKey/LIST never run for it.
    const st = await cliProvider(ctx).catch(() => ({ enabled: false, state: 'not_installed' as const }))
    const rows = CLI_MODELS.flatMap((id) => describeModel(p, id) ?? [])
    if (st.enabled && st.state === 'signed_in') return { id: p, name: NAMES[p], connected: true, source: null, models: rows.map((m) => ({ ...m, pays: 'plan' as const })) }
    const why = !st.enabled ? CLI_WHY.off : st.state === 'signed_in' ? CLI_WHY.off : CLI_WHY[st.state]
    return { id: p, name: NAMES[p], connected: false, source: null, models: [], unavailable: rows.map((m) => ({ ...m, unavailable: why })) }
  }
  // openai: only the ChatGPT login's models; there is no key path.
  const models = await planModels(ctx).catch(() => [])
  noteModels(models)
  return { id: p, name: NAMES[p], connected: models.length > 0, source: null, models }
}
/** Model ids the owner can pick right now: the same set the composer's picker offers (plan models, connected providers, a custom provider's models, local when it runs). */
export async function usableModels(ctx: Ctx, f?: typeof fetch): Promise<string[]> {
  const list = await allProviders(ctx, f)
  const ids = new Set<string>()
  for (const p of list) for (const m of p.models) if (m.pays === 'plan' || p.connected) ids.add(m.id)
  return [...ids]
}
export const allProviders = (ctx: Ctx, f?: typeof fetch): Promise<ProviderInfo[]> => Promise.all(PROVIDER_IDS.filter((p) => p === 'openai' || p === 'local' || p === 'claude-cli').map((p) => providerInfo(ctx, p, f)))
/** Model ids last listed for a provider, or undefined when nothing is cached. */
export const cachedModels = (ctx: Ctx, p: AnyProviderId): string[] | undefined => cache.get(cacheKey(ctx, p))?.models?.map((m) => m.id)
const changed = new Set<(ctx: Ctx) => void>()
/** Run `fn` whenever a provider's key or model list is forgotten (a key was added, removed or replaced). Returns the unsubscribe. */
export const onProvidersChanged = (fn: (ctx: Ctx) => void): (() => void) => { changed.add(fn); return () => { changed.delete(fn) } }
export const forgetModels = (ctx: Ctx, p: AnyProviderId): boolean => { const had = cache.delete(cacheKey(ctx, p)); for (const f of changed) { try { f(ctx) } catch { /* a listener must never break a key change */ } } return had }

