import os from 'node:os'
import { CODE_ENGINES, type CodeEngineId, type ModelInfo, type OpenCodeStatus, type ProviderInfo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { noteModels } from '../../providers/registry.js'
import { connectedProviders, ocApi } from './api.js'
import { NOT_INSTALLED, openCodeVersion, resolveOpenCode, SIGNED_OUT, startServer } from './cli.js'

// The switches live in a plugin kv row (like the Claude plan switch): `PUT /api/settings` never touches it.
const CFG = 'opencode:config'
export interface OpenCodeConfig { defaultEngine: CodeEngineId; /** A Bot's own chat turns may run on `opencode:` models. Spends the owner's own OpenCode login, so off until they say so. */ botModels: boolean }
export function openCodeConfig(ctx: Ctx): OpenCodeConfig {
  try { const j = JSON.parse(kvGet(ctx.db, CFG) || '{}'); return { defaultEngine: (CODE_ENGINES as readonly string[]).includes(j.defaultEngine) ? j.defaultEngine : 'claude-code', botModels: j.botModels === true } } catch { return { defaultEngine: 'claude-code', botModels: false } }
}
export const setOpenCodeConfig = (ctx: Ctx, patch: Partial<OpenCodeConfig>): OpenCodeConfig => {
  const next = { ...openCodeConfig(ctx), ...patch }
  kvSet(ctx.db, CFG, JSON.stringify(next))
  return next
}
export const defaultEngine = (ctx: Ctx): CodeEngineId => openCodeConfig(ctx).defaultEngine
export const setDefaultEngine = (ctx: Ctx, e: CodeEngineId): void => void setOpenCodeConfig(ctx, { defaultEngine: e })

interface Listed { id: string; label: string; contextWindow?: number; priceIn?: number; priceOut?: number }
interface Raw { at: number; installed: boolean; version?: string; path?: string; signedIn?: boolean; saved?: number; models?: Listed[]; error?: string }
const TTL = 60_000
let raw: Raw | undefined
let refreshing: Promise<void> | undefined
export const resetStatus = (): void => { raw = undefined; refreshing = undefined }

/** One short-lived `opencode serve` (read-only calls: providers, saved approvals) to see whether the owner is signed in. Never lists credentials: only provider ids. */
async function probe(): Promise<Raw> {
  const bin = resolveOpenCode()
  if (!bin) return { at: Date.now(), installed: false }
  const version = await openCodeVersion(bin)
  let server
  try {
    server = await startServer(bin, os.tmpdir(), process.env, { startupMs: 15_000 })
    const api = ocApi(server.url, server.password)
    const providers = await connectedProviders(api, os.tmpdir())
    const saved = await savedApprovals(api)
    return { at: Date.now(), installed: true, path: bin, ...(version ? { version } : {}), signedIn: providers.length > 0, saved: saved.length, models: providers.length ? await listModels(api, providers) : [] }
  } catch (e) {
    return { at: Date.now(), installed: true, path: bin, ...(version ? { version } : {}), error: e instanceof Error ? e.message.slice(0, 200) : 'OpenCode could not be checked' }
  } finally { server?.kill() }
}

/** What the owner's signed-in providers offer that can drive a Bot: tool-capable, enabled, not retired. The free public provider is left out, like it does not count as signed in. */
export async function listModels(api: Pick<ReturnType<typeof ocApi>, 'get'>, providers: string[]): Promise<Listed[]> {
  type M = { id: string; providerID: string; name?: string; enabled?: boolean; status?: string; capabilities?: { tools?: boolean }; limit?: { context?: number }; cost?: { input?: number; output?: number }[] }
  const all = (await api.get<M[]>('/api/model', os.tmpdir()).catch(() => [])) ?? []
  return all.filter((m) => providers.includes(m.providerID) && m.enabled !== false && m.status !== 'deprecated' && m.capabilities?.tools !== false).map((m) => ({
    id: `opencode:${m.providerID}/${m.id}`, label: `${m.name || m.id} · ${m.providerID}`,
    ...(m.limit?.context ? { contextWindow: m.limit.context } : {}), ...(m.cost?.[0]?.input !== undefined ? { priceIn: m.cost[0].input, priceOut: m.cost[0].output ?? 0 } : {}),
  })).sort((a, b) => a.label.localeCompare(b.label))
}

/** Every project's saved "always allow" approvals: they answer before our ask rules do. */
async function savedApprovals(api: ReturnType<typeof ocApi>): Promise<{ dir: string; id: string }[]> {
  const projects = (await api.get<{ canonical?: string; directory?: string; worktree?: string }[]>('/api/project').catch(() => [])) ?? []
  const out: { dir: string; id: string }[] = []
  for (const dir of new Set([os.tmpdir(), ...projects.map((p) => p.canonical ?? p.directory ?? p.worktree).filter((d): d is string => typeof d === 'string')])) {
    for (const s of (await api.get<{ id: string }[]>('/api/permission/saved', dir).catch(() => [])) ?? []) out.push({ dir, id: s.id })
  }
  return out
}

/** Settings > Models > OpenCode "Clear saved approvals": the owner's own decision, and only their saved approvals. Returns how many went. */
export async function clearSavedApprovals(): Promise<number> {
  const bin = resolveOpenCode()
  if (!bin) return 0
  const server = await startServer(bin, os.tmpdir(), process.env, { startupMs: 15_000 })
  try {
    const api = ocApi(server.url, server.password)
    const all = await savedApprovals(api)
    for (const s of all) await api.del(`/api/permission/saved/${s.id}`, s.dir).catch(() => undefined)
    resetStatus()
    return all.length
  } finally { server.kill() }
}

function derive(ctx: Ctx, r: Raw | undefined): OpenCodeStatus {
  const cfg = openCodeConfig(ctx)
  const base = { defaultEngine: cfg.defaultEngine, enabled: !ctx.plugins.isOff('opencode'), botModels: cfg.botModels, models: [] as { id: string; label: string }[] }
  if (!r) return { state: 'ready', ...base } // not looked at yet
  const more = { ...(r.version ? { version: r.version } : {}), ...(r.path ? { path: r.path } : {}), ...(r.saved ? { saved: r.saved } : {}) }
  if (!r.installed) return { state: 'not_installed', hint: NOT_INSTALLED, ...base }
  if (r.error) return { state: 'error', hint: r.error, ...more, ...base }
  if (!r.signedIn) return { state: 'signed_out', hint: SIGNED_OUT, ...more, ...base }
  return { state: 'ready', ...more, ...base, models: (r.models ?? []).map((m) => ({ id: m.id, label: m.label })) }
}

/** Cached 60 s; a stale value is returned while a refresh runs, so only the first call waits. */
export async function openCodeStatus(ctx: Ctx, fresh = false): Promise<OpenCodeStatus> {
  if (fresh || !raw) { if (fresh) raw = undefined; await refresh() } else if (Date.now() - raw.at > TTL) void refresh()
  return derive(ctx, raw)
}
const refresh = (): Promise<void> => (refreshing ??= probe().then((r) => { raw = r }).catch(() => {}).finally(() => { refreshing = undefined }))
/** Whatever is cached right now, never waiting (the plugin status and /health must not). */
export const cachedStatus = (ctx: Ctx): OpenCodeStatus => derive(ctx, raw)

/** The `opencode` provider row for model pickers: only models that can run right now (turned on, plugin on, signed in). Nothing is probed while the switch is off. */
export async function openCodeProvider(ctx: Ctx): Promise<ProviderInfo> {
  const none: ProviderInfo = { id: 'opencode', name: 'OpenCode', connected: false, source: null, models: [] }
  if (!openCodeConfig(ctx).botModels || ctx.plugins.isOff('opencode')) return none
  if (!raw) await Promise.race([refresh(), new Promise((r) => setTimeout(r, 12_000))]) // the first look starts OpenCode; later ones read the cache
  else if (Date.now() - raw.at > TTL) void refresh()
  if (!raw || raw.error || !raw.installed || !raw.signedIn) return none
  const models: ModelInfo[] = (raw.models ?? []).map((m) => ({ id: m.id, label: m.label, pays: 'plan' as const, ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}), ...(m.priceIn !== undefined ? { priceIn: m.priceIn, priceOut: m.priceOut } : {}) }))
  noteModels(models)
  return { ...none, connected: models.length > 0, models }
}
