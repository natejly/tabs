import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { AnyProviderId, ClaudePlanStatus, CustomProvider, ModelInfo, ProviderId, ProviderInfo } from '@boathouse/protocol'
import { PROVIDER_IDS } from '@boathouse/protocol'
import { apiKey } from '../config.js'
import type { Ctx } from '../ctx.js'
import { rememberSecret } from '../redact.js'
import { open, seal } from '../secrets.js'
import { HttpError } from '../util.js'
import { endpointOf, listedLocal, saveEndpoint } from '../plugins/local/index.js'
import { listFireworks } from './fireworks.js'
import { listCustom } from './custom.js'
import { describeModel, isBuiltin, OPENAI_MODELS, tierModel } from './models.js'
import { noteModels } from './registry.js'
import { listOpenAI } from './openai.js'
import { failure, ProviderError } from './wire.js'

export const NAMES: Record<ProviderId, string> = { anthropic: 'Anthropic', openai: 'OpenAI', fireworks: 'Fireworks', local: 'Local', 'claude-cli': 'Claude plan', opencode: 'OpenCode' }
const ENV: Record<ProviderId, () => string | undefined> = {
  anthropic: () => apiKey(),
  openai: () => process.env.OPENAI_API_KEY || undefined,
  fireworks: () => process.env.FIREWORKS_API_KEY || undefined,
  local: () => undefined,
  'claude-cli': () => undefined,
  opencode: () => undefined,
}
interface Rec { id: string; enc: string; last4: string }
/** Sealed record id: the built-in id, or `custom:<slug>` (the `keyRef` of a custom provider). */
const recId = (p: AnyProviderId): string => (isBuiltin(p) ? p : `custom:${p}`)
const recs = (ctx: Ctx) => ctx.store<Rec>('provider_keys')

/** Stored key (decrypted) first, then the server's .env. A key that cannot be decrypted is treated as absent. */
export function resolveKey(ctx: Ctx, p: AnyProviderId): { key: string; source: 'env' | 'settings'; last4: string } | undefined {
  const r = recs(ctx).get(recId(p))
  if (r) {
    try { const key = open(ctx.cfg.dataRoot, r.enc); rememberSecret(key); return { key, source: 'settings', last4: r.last4 } } catch { /* fall through to env */ }
  }
  const key = isBuiltin(p) ? ENV[p]() : undefined
  rememberSecret(key)
  return key ? { key, source: 'env', last4: key.slice(-4) } : undefined
}
export const storeKey = (ctx: Ctx, p: AnyProviderId, key: string): void => {
  rememberSecret(key)
  recs(ctx).put({ id: recId(p), enc: seal(ctx.cfg.dataRoot, key), last4: key.slice(-4) })
}
export const removeKey = (ctx: Ctx, p: AnyProviderId): void => {
  if (p === 'claude-cli') throw new HttpError(400, 'Claude plan has no key to remove. Turn it off in Settings → Models.')
  if (p === 'opencode') throw new HttpError(400, 'OpenCode has no key here. Sign in with `opencode auth login`; turn the models off in Settings → Models.')
  void recs(ctx).del(recId(p))
}

export async function listAnthropic(key: string, f: typeof fetch = fetch): Promise<ModelInfo[]> {
  const res = await f('https://api.anthropic.com/v1/models?limit=100', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } })
  if (!res.ok) throw await failure('Anthropic', res)
  const j = (await res.json()) as { data?: { id: string; max_input_tokens?: number }[] }
  return (j.data ?? []).flatMap((m) => describeModel('anthropic', m.id, m.max_input_tokens) ?? [])
}
const LIST: Record<ProviderId, (key: string, f?: typeof fetch) => Promise<ModelInfo[]>> = {
  anthropic: listAnthropic, openai: listOpenAI, fireworks: listFireworks, local: async () => [], 'claude-cli': async () => [], opencode: async () => [],
}

/** Plain-language reason a key check failed. */
export function keyProblem(p: AnyProviderId, e: unknown, name?: string): string {
  const n = name ?? (isBuiltin(p) ? NAMES[p] : p)
  const s = e instanceof ProviderError ? e.status : undefined
  if (s === 401 || s === 403) return `${n} didn't accept that key. Check that it's copied in full and still active.`
  if (s === 429) return `${n} is rate limiting this key. Try again in a minute.`
  if (s) return `${n} had a problem (error ${s}). Try again shortly.`
  return `Couldn't reach ${n}. Check the internet connection and try again.`
}

const OK_MS = 10 * 60_000
const ERR_MS = 30_000
const cache = new Map<string, { at: number; key: string; models?: ModelInfo[]; error?: string }>()
const cacheKey = (ctx: Ctx, p: AnyProviderId) => `${ctx.cfg.dataRoot}:${p}`
const ANTHROPIC_CATALOG = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
/** Rows a provider would offer with a key, each carrying why it is disabled. Never mixed into `models`, so nothing can route to one. */
async function lockedModels(ctx: Ctx, p: ProviderId, have: Set<string>): Promise<ModelInfo[]> {
  const reason = p === 'openai' ? 'Needs an OpenAI API key' : `Needs ${p === 'anthropic' ? 'an Anthropic' : 'a Fireworks'} API key`
  const rows = p === 'openai' ? OPENAI_MODELS.flatMap((m) => describeModel('openai', m.id) ?? [])
    : p === 'anthropic' ? ANTHROPIC_CATALOG.flatMap((id) => describeModel('anthropic', id) ?? [])
    : [tierModel('fireworks', 'medium'), tierModel('fireworks', 'low')].flatMap((m) => describeModel('fireworks', m.slice('fireworks:'.length)) ?? [])
  return rows.filter((m) => !have.has(m.id)).map((m) => ({ ...m, unavailable: reason }))
}
/** Filled by the Claude plan plugin when it loads: its switch and the CLI's sign-in state, from a cache (never blocks long). */
let cliProvider: (ctx: Ctx) => Promise<{ enabled: boolean; state: ClaudePlanStatus['state'] }> = async () => ({ enabled: false, state: 'not_installed' })
export const setCliProvider = (fn: typeof cliProvider): void => { cliProvider = fn }
/** Filled by the OpenCode plugin when it loads: its own row (the models come from the owner's CLI, so there is no static list). Without it OpenCode is off. */
let openCodeProvider: ((ctx: Ctx) => Promise<ProviderInfo>) | undefined
export const setOpenCodeProvider = (fn: typeof openCodeProvider): void => { openCodeProvider = fn }
const CLI_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
const CLI_WHY = { off: `Turn on Claude plan in ${SETTINGS_PATHS.claudePlan}`, not_installed: 'Install the claude CLI', signed_out: `Go to ${SETTINGS_PATHS.claudePlan} and choose Sign in with Claude`, expired: `Claude sign-in expired: go to ${SETTINGS_PATHS.claudePlan} and choose Sign in with Claude` }
/** Filled by the ChatGPT plugin when it loads. Empty until then. */
let planModels: (ctx: Ctx) => Promise<ModelInfo[]> = async () => []
export const setPlanModels = (fn: (ctx: Ctx) => Promise<ModelInfo[]>): void => { planModels = fn }

/** Validate + list; models cached per provider for 10 minutes (failures for 30 seconds) and dropped when the key changes. */
import { fakeModels } from './fake.js'

export async function providerInfo(ctx: Ctx, p: AnyProviderId, f?: typeof fetch): Promise<ProviderInfo> {
  if (!isBuiltin(p)) {
    const cp = ctx.settings.get().customProviders.find((x) => x.id === p)
    if (!cp) throw new HttpError(404, 'No such provider')
    return customInfo(ctx, cp, f)
  }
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
  if (p === 'opencode') return (await openCodeProvider?.(ctx).catch(() => undefined)) ?? { id: p, name: NAMES[p], connected: false, source: null, models: [] }
  const k = resolveKey(ctx, p)
  const base = { id: p, name: NAMES[p] }
  if (!k) {
    const plan = p === 'openai' ? await planModels(ctx).catch(() => []) : []
    return { ...base, connected: false, source: null, models: plan, unavailable: await lockedModels(ctx, p, new Set(plan.map((m) => m.id))) }
  }
  const ck = cacheKey(ctx, p)
  let c = cache.get(ck)
  if (!c || c.key !== k.key || Date.now() - c.at > (c.error ? ERR_MS : OK_MS)) {
    try { c = { at: Date.now(), key: k.key, models: process.env.BOATHOUSE_FAKE_PROVIDER === '1' ? fakeModels(p) : await LIST[p](k.key, f) } } catch (e) { c = { at: Date.now(), key: k.key, error: keyProblem(p, e) } }
    cache.set(ck, c)
  }
  const plan = p === 'openai' ? await planModels(ctx).catch(() => []) : []
  const ids = new Set(plan.map((m) => m.id))
  const models = [...plan, ...(c.models ?? []).filter((m) => !ids.has(m.id)).map((m) => ({ ...m, pays: 'key' as const }))]
  noteModels(models)
  return { ...base, connected: !c.error, source: k.source, last4: k.last4, ...(c.error ? { error: c.error } : {}), models }
}

/** A custom provider: its /models list (cached like the others) plus the ids the owner added by hand, which stay usable when listing fails. */
async function customInfo(ctx: Ctx, cp: CustomProvider, f?: typeof fetch): Promise<ProviderInfo> {
  const k = resolveKey(ctx, cp.id)
  const stamp = `${cp.baseUrl}\n${k?.key ?? ''}`
  const ck = cacheKey(ctx, cp.id)
  let c = cache.get(ck)
  if (!c || c.key !== stamp || Date.now() - c.at > (c.error ? ERR_MS : OK_MS)) {
    try { c = { at: Date.now(), key: stamp, models: await listCustom(cp, k?.key, f) } } catch (e) { c = { at: Date.now(), key: stamp, error: keyProblem(cp.id, e, cp.name) } }
    cache.set(ck, c)
  }
  const listed = (c.models ?? []).map((m) => ({ ...m, pays: 'key' as const }))
  const seen = new Set(listed.map((m) => m.id))
  const manual = (cp.models ?? []).map((id) => ({ id: `${cp.id}:${id}`, label: id, pays: 'key' as const })).filter((m) => !seen.has(m.id))
  const models = [...listed, ...manual]
  noteModels(models)
  return { id: cp.id, name: cp.name, custom: true, baseUrl: cp.baseUrl, connected: !c.error, source: k ? k.source : null, ...(k ? { last4: k.last4 } : {}), ...(c.error ? { error: c.error } : {}), models }
}
/** Model ids the owner can pick right now: the same set the composer's picker offers (plan models, connected providers, a custom provider's models, local when it runs). */
export async function usableModels(ctx: Ctx, f?: typeof fetch): Promise<string[]> {
  const list = await allProviders(ctx, f)
  const ids = new Set<string>()
  for (const p of list) for (const m of p.models) if (m.pays === 'plan' || p.connected || p.custom) ids.add(m.id)
  return [...ids]
}
export const allProviders = (ctx: Ctx, f?: typeof fetch): Promise<ProviderInfo[]> => Promise.all([...PROVIDER_IDS, ...ctx.settings.get().customProviders.map((c) => c.id)].map((p) => providerInfo(ctx, p, f)))
/** Model ids last listed for a provider, or undefined when nothing is cached. */
export const cachedModels = (ctx: Ctx, p: AnyProviderId): string[] | undefined => cache.get(cacheKey(ctx, p))?.models?.map((m) => m.id)
const changed = new Set<(ctx: Ctx) => void>()
/** Run `fn` whenever a provider's key or model list is forgotten (a key was added, removed or replaced). Returns the unsubscribe. */
export const onProvidersChanged = (fn: (ctx: Ctx) => void): (() => void) => { changed.add(fn); return () => { changed.delete(fn) } }
export const forgetModels = (ctx: Ctx, p: AnyProviderId): boolean => { const had = cache.delete(cacheKey(ctx, p)); for (const f of changed) { try { f(ctx) } catch { /* a listener must never break a key change */ } } return had }

/** PUT: check the key against the provider first; only a working key is stored. */
export async function connect(ctx: Ctx, p: ProviderId, key: string, f?: typeof fetch): Promise<ProviderInfo> {
  if (p === 'opencode') throw new HttpError(400, 'OpenCode uses its own sign-in, not a key. Run `opencode auth login` in Terminal, then turn it on in Settings → Models.')
  if (p === 'claude-cli') throw new HttpError(400, 'Claude plan uses your claude CLI sign-in, not a key. Turn it on in Settings → Models.')
  if (p === 'local') { saveEndpoint(ctx, endpointOf(ctx), key); forgetModels(ctx, p); return providerInfo(ctx, p, f) }
  try { await LIST[p](key, f) } catch (e) { throw new HttpError(400, keyProblem(p, e)) }
  storeKey(ctx, p, key)
  forgetModels(ctx, p)
  return providerInfo(ctx, p, f)
}
