import os from 'node:os'
import type { CodeEngineId, OpenCodeStatus } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { connectedProviders, ocApi } from './api.js'
import { NOT_INSTALLED, openCodeVersion, resolveOpenCode, SIGNED_OUT, startServer } from './cli.js'

// The global default engine lives in a plugin kv row (like the Claude plan switch): `PUT /api/settings` never touches it.
const CFG = 'opencode:config'
export const defaultEngine = (ctx: Ctx): CodeEngineId => { try { return JSON.parse(kvGet(ctx.db, CFG) || '{}').defaultEngine === 'opencode' ? 'opencode' : 'claude-code' } catch { return 'claude-code' } }
export const setDefaultEngine = (ctx: Ctx, e: CodeEngineId): void => kvSet(ctx.db, CFG, JSON.stringify({ defaultEngine: e }))

interface Raw { at: number; installed: boolean; version?: string; path?: string; signedIn?: boolean; saved?: number; error?: string }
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
    const signedIn = (await connectedProviders(api, os.tmpdir())).length > 0
    const saved = await savedApprovals(api)
    return { at: Date.now(), installed: true, path: bin, ...(version ? { version } : {}), signedIn, saved: saved.length }
  } catch (e) {
    return { at: Date.now(), installed: true, path: bin, ...(version ? { version } : {}), error: e instanceof Error ? e.message.slice(0, 200) : 'OpenCode could not be checked' }
  } finally { server?.kill() }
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
  const base = { defaultEngine: defaultEngine(ctx), enabled: !ctx.plugins.isOff('opencode') }
  if (!r) return { state: 'ready', ...base } // not looked at yet
  const more = { ...(r.version ? { version: r.version } : {}), ...(r.path ? { path: r.path } : {}), ...(r.saved ? { saved: r.saved } : {}) }
  if (!r.installed) return { state: 'not_installed', hint: NOT_INSTALLED, ...base }
  if (r.error) return { state: 'error', hint: r.error, ...more, ...base }
  if (!r.signedIn) return { state: 'signed_out', hint: SIGNED_OUT, ...more, ...base }
  return { state: 'ready', ...more, ...base }
}

/** Cached 60 s; a stale value is returned while a refresh runs, so only the first call waits. */
export async function openCodeStatus(ctx: Ctx, fresh = false): Promise<OpenCodeStatus> {
  if (fresh || !raw) { if (fresh) raw = undefined; await refresh() } else if (Date.now() - raw.at > TTL) void refresh()
  return derive(ctx, raw)
}
const refresh = (): Promise<void> => (refreshing ??= probe().then((r) => { raw = r }).catch(() => {}).finally(() => { refreshing = undefined }))
/** Whatever is cached right now, never waiting (the plugin status and /health must not). */
export const cachedStatus = (ctx: Ctx): OpenCodeStatus => derive(ctx, raw)
