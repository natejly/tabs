import { FALLBACK_CLAUDE_MODELS, SETTINGS_PATHS } from '@boathouse/protocol'
import type { AnyProviderId, ClaudePlanStatus, CursorStatus, ModelInfo, ProviderId, ProviderInfo } from '@boathouse/protocol'
import { PROVIDER_IDS } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'
import { listedLocal } from '../plugins/local/index.js'
import { claudeCatalog, claudeFamily, familiesOf, newestOf } from './modelcatalog.js'
import { claudeLabel, describeModel, type CliChatProvider } from './models.js'
import { noteModels } from './registry.js'

export const NAMES: Record<ProviderId, string> = { anthropic: 'Anthropic', openai: 'ChatGPT', fireworks: 'Fireworks', local: 'Local', 'claude-cli': 'Claude plan' }
const cache = new Map<string, { models?: ModelInfo[] }>()
const cacheKey = (ctx: Ctx, p: AnyProviderId) => `${ctx.cfg.dataRoot}:${p}`
/** Filled by the Claude plan plugin when it loads: its switch and the CLI's sign-in state, from a cache (never blocks long). */
let cliProvider: (ctx: Ctx) => Promise<{ enabled: boolean; state: ClaudePlanStatus['state'] }> = async () => ({ enabled: false, state: 'not_installed' })
export const setCliProvider = (fn: typeof cliProvider): void => { cliProvider = fn }
/**
 * The Claude plan's rows: every model of the live list (providers/modelcatalog.ts), newest first, then one alias row per family
 * (`claude-cli:opus`) that always runs that family's newest model. Models older than their family's newest are marked `older`.
 */
export function claudePlanRows(): ModelInfo[] {
  const list = claudeCatalog()
  const rows = list.flatMap((m) => {
    const d = describeModel('claude-cli', m.id)
    const fam = claudeFamily(m.id)
    return d ? [{ ...d, group: fam && newestOf(fam, list)?.id !== m.id ? 'older' as const : 'latest' as const }] : []
  })
  const aliases = familiesOf(list).flatMap((fam): ModelInfo[] => {
    const n = newestOf(fam, list)
    const name = n ? (n.label ?? claudeLabel(n.id) ?? n.id) : ''
    return n ? [{ id: `claude-cli:${fam}`, label: `Newest ${fam[0]!.toUpperCase()}${fam.slice(1)}`, hint: `Now ${name.replace(/^Claude\s+/i, '')}`, group: 'latest' }] : []
  })
  return [...rows, ...aliases]
}
const CLI_WHY = { off: `Turn on Claude plan in ${SETTINGS_PATHS.claudePlan}`, not_installed: 'Install the claude CLI', signed_out: `Go to ${SETTINGS_PATHS.claudePlan} and choose Sign in with Claude`, expired: `Claude sign-in expired: go to ${SETTINGS_PATHS.claudePlan} and choose Sign in with Claude` }
/** Filled by the ChatGPT plugin when it loads. Empty until then. */
let planModels: (ctx: Ctx) => Promise<ModelInfo[]> = async () => []
export const setPlanModels = (fn: (ctx: Ctx) => Promise<ModelInfo[]>): void => { planModels = fn }


/**
 * The Cursor and Grok CLIs as chat models: no key, no model call. The rows come from the status the coding engines already keep (`cursor-agent models`, `grok models`, cached 60 s there),
 * so this adds no process of its own. `pays` stays unset on purpose: an older desktop dumps every `pays: 'plan'` row into the ChatGPT bucket, and unset gives it a rail named after the provider.
 */
export type CliChatStatus = Pick<CursorStatus, 'models' | 'enabled' | 'state' | 'hint'>
/** Filled by the cursor-cli and grok-cli plugins when they load (the same pattern as setPlanModels). Unregistered reads as not installed. */
const cliStatus: Partial<Record<CliChatProvider, (ctx: Ctx) => Promise<CliChatStatus>>> = {}
export const setCliChatStatus = (p: CliChatProvider, fn: (ctx: Ctx) => Promise<CliChatStatus>): void => { cliStatus[p] = fn }
const CLI_CHAT: Record<CliChatProvider, { name: string; skip: string; sample: ModelInfo; off: string; missing: string; signedOut: string }> = {
  cursor: { name: 'Cursor', skip: 'auto', sample: { id: 'cursor:auto', label: 'Auto' }, off: 'Cursor is off: turn it on in Settings > Connections > Apps', missing: 'Cursor is not installed', signedOut: 'Cursor is not signed in: run cursor-agent login in Terminal' },
  grok: { name: 'Grok', skip: 'default', sample: { id: 'grok:default', label: 'Default' }, off: 'Grok is off: turn it on in Settings > Connections > Apps', missing: 'The grok CLI is not installed', signedOut: 'Grok is not signed in: run grok login in Terminal' },
}
const oneLine = (t: string): string => t.replace(/\s+/g, ' ').trim().slice(0, 140)

async function cliChatInfo(ctx: Ctx, p: CliChatProvider): Promise<ProviderInfo> {
  const c = CLI_CHAT[p]
  const st = await cliStatus[p]?.(ctx).catch(() => undefined)
  const rows = (st?.models ?? []).filter((m) => m.id !== c.skip || p === 'cursor').map((m): ModelInfo => ({ id: `${p}:${m.id}`, label: m.label || m.id, ...(m.isDefault && p === 'grok' ? { hint: 'Default' } : {}) }))
  if (st?.enabled && st.state === 'ready') return { id: p, name: c.name, connected: true, source: null, models: rows }
  const why = !st ? c.missing : !st.enabled ? c.off : st.state === 'not_installed' ? c.missing : st.state === 'signed_out' ? c.signedOut : oneLine(st.hint ?? c.signedOut)
  return { id: p, name: c.name, connected: false, source: null, models: [], unavailable: (rows.length ? rows : [c.sample]).map((m) => ({ ...m, unavailable: why })) }
}

export async function providerInfo(ctx: Ctx, p: ProviderId, f?: typeof fetch): Promise<ProviderInfo> {
  if (p === 'local') {
    const models = (await listedLocal(ctx).catch(() => [])).map((m) => ({ ...m, pays: 'local' as const }))
    noteModels(models)
    return { id: 'local', name: 'Local', connected: models.length > 0, source: null, models }
  }
  if (p === 'claude-cli') {
    // No key and no model list call: the owner's CLI login is the only credential, so resolveKey/LIST never run for it.
    const st = await cliProvider(ctx).catch(() => ({ enabled: false, state: 'not_installed' as const }))
    const rows = claudePlanRows()
    if (st.enabled && st.state === 'signed_in') return { id: p, name: NAMES[p], connected: true, source: null, models: rows.map((m) => ({ ...m, pays: 'plan' as const })) }
    const why = !st.enabled ? CLI_WHY.off : st.state === 'signed_in' ? CLI_WHY.off : CLI_WHY[st.state]
    return { id: p, name: NAMES[p], connected: false, source: null, models: [], unavailable: rows.map((m) => ({ ...m, unavailable: why })) }
  }
  // openai: only the ChatGPT login's models; there is no key path.
  const models = await planModels(ctx).catch(() => [])
  noteModels(models)
  return { id: p, name: NAMES[p], connected: models.length > 0, source: null, models }
}
/**
 * A full Claude id that no list holds (released after the list was read) on a connected Claude plan. It is usable: the plan runs any id the account may use,
 * and one it may not fails at the CLI with its own message. Without this an exact pick was dropped for the Bot's default, a quiet swap.
 */
const UNLISTED_CLAUDE = /^claude-cli:(claude-[a-z]+-\d{1,2}(?:-\d{1,2})?(?:-\d{8})?)(?:\[1m\])?$/ // a versioned id of a family the list knows: a typo is still refused
export function usableIn(ids: Iterable<string>, model: string): boolean {
  let plan = false
  for (const id of ids) { if (id === model) return true; if (id.startsWith('claude-cli:')) plan = true }
  const id = UNLISTED_CLAUDE.exec(model)?.[1]
  return plan && !!id && [...familiesOf(), ...familiesOf(FALLBACK_CLAUDE_MODELS)].includes(claudeFamily(id) ?? '')
}
/** Model ids the owner can pick right now: the same set the composer's picker offers (plan models, connected providers, a custom provider's models, local when it runs). */
export async function usableModels(ctx: Ctx, f?: typeof fetch): Promise<string[]> {
  const list = await allProviders(ctx, f)
  const ids = new Set<string>()
  for (const p of list) for (const m of p.models) if (m.pays === 'plan' || p.connected) ids.add(m.id)
  return [...ids]
}
/** The model a first chat can use when Claude cannot run: the first model of the first connected route, in the order ChatGPT, local server, Cursor, Grok. Claude is not a candidate (the caller keeps it while the plan is on). Pure. */
const ROUTE_ORDER: AnyProviderId[] = ['openai', 'local', 'cursor', 'grok']
export const firstUsableModel = (list: ProviderInfo[]): string | undefined => {
  for (const id of ROUTE_ORDER) {
    const m = list.find((p) => p.id === id && p.connected)?.models[0]
    if (m) return m.id
  }
  return undefined
}
export const allProviders = async (ctx: Ctx, f?: typeof fetch): Promise<ProviderInfo[]> => {
  const [builtin, cli] = await Promise.all([
    Promise.all(PROVIDER_IDS.filter((p) => p === 'openai' || p === 'local' || p === 'claude-cli').map((p) => providerInfo(ctx, p, f))),
    Promise.all((['cursor', 'grok'] as const).map((p) => cliChatInfo(ctx, p))),
  ])
  return [...builtin, ...cli]
}
/** Model ids last listed for a provider, or undefined when nothing is cached. */
export const cachedModels = (ctx: Ctx, p: AnyProviderId): string[] | undefined => cache.get(cacheKey(ctx, p))?.models?.map((m) => m.id)
const changed = new Set<(ctx: Ctx) => void>()
/** Run `fn` whenever a provider's key or model list is forgotten (a key was added, removed or replaced). Returns the unsubscribe. */
export const onProvidersChanged = (fn: (ctx: Ctx) => void): (() => void) => { changed.add(fn); return () => { changed.delete(fn) } }
export const forgetModels = (ctx: Ctx, p: AnyProviderId): boolean => { const had = cache.delete(cacheKey(ctx, p)); for (const f of changed) { try { f(ctx) } catch { /* a listener must never break a key change */ } } return had }

