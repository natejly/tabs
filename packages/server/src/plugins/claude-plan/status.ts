import { execFile, spawn } from 'node:child_process'
import type { ClaudePlanStatus, ClaudePlanWindow } from '@boathouse/protocol'
import { tmpdir } from 'node:os'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { forgetModels } from '../../providers/keys.js'
import { resolveClaudeCli } from '../claude-code/cli.js'
import { cliEnv } from './client.js'
import { offline } from '../../offline.js'
import { engineChanged } from '../claude-code/clistate.js'

/** The owner's installed CLI first (its login is what `auth status` reports), the SDK's bundled binary only as a fallback. */
export const defaultBin = (): string => resolveClaudeCli(undefined, { preferInstalled: true }) ?? 'claude'

// The switches live in a plugin kv row, not in Settings, so `PUT /api/settings` can never turn this backend on.
const CFG = 'claudeplan:config'
export interface PlanConfig { enabled: boolean; prewarm: boolean }
export function planConfig(ctx: Ctx): PlanConfig {
  try {
    const j = JSON.parse(kvGet(ctx.db, CFG) || '{}')
    return { enabled: j.enabled === true, prewarm: j.prewarm === true }
  } catch { return { enabled: false, prewarm: false } }
}
export function setPlanConfig(ctx: Ctx, patch: Partial<PlanConfig>): PlanConfig {
  const next = { ...planConfig(ctx), ...patch }
  kvSet(ctx.db, CFG, JSON.stringify(next))
  forgetModels(ctx, 'claude-cli') // a chat's model pick on the plan must follow the switch at once (this was the key routes' job)
  return next
}

interface Raw { at: number; installed: boolean; loggedIn: boolean; method?: string; plan?: string; version?: string }
const TTL = 60_000
let raw: Raw | undefined
let refreshing: Promise<void> | undefined
/** Sign-in health as the runs saw it: the CLI cannot be asked whether a token is still good without reading it, which is off limits. */
let seenOk = false
let authBad = false
export function noteAuth(ok: boolean): void {
  if (ok) { seenOk = true; authBad = false } else authBad = true
}
/** The newest rate_limit_event per window. The CLI sends them as runs go, so a window shows only once it has been reported. */
const windows = new Map<string, ClaudePlanWindow>()
export function noteLimit(info: unknown): void {
  const i = info as { status?: unknown; rateLimitType?: unknown; utilization?: unknown; resetsAt?: unknown } | null
  if (!i || typeof i.rateLimitType !== 'string' || typeof i.status !== 'string') return
  const t = Number(i.resetsAt)
  windows.set(i.rateLimitType, {
    kind: i.rateLimitType, status: i.status,
    ...(typeof i.utilization === 'number' && Number.isFinite(i.utilization) ? { percent: i.utilization * 100 } : {}), // the event's utilization is a 0-1 fraction (surpassedThreshold is too)
    ...(t > 0 ? { resetsAt: t < 1e12 ? t * 1000 : t } : {}),
  })
}

// EXPERIMENTAL: the CLI's `get_usage` control request (the SDK calls it usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET) returns every plan window at once.
// Its shape may change without notice, so everything here is defensive and a failure just falls back to the rate_limit_event windows.
const humanize = (k: string): string => { const s = k.replace(/_/g, ' '); return s[0]!.toUpperCase() + s.slice(1) }
export function parseUsage(resp: unknown): ClaudePlanWindow[] {
  const rl = (resp as { rate_limits?: Record<string, unknown> } | null)?.rate_limits
  if (!rl || typeof rl !== 'object') return []
  const one = (kind: string, v: any, label?: string): ClaudePlanWindow[] => {
    if (!v || typeof v !== 'object' || typeof v.utilization !== 'number' || !Number.isFinite(v.utilization)) return []
    const t = typeof v.resets_at === 'string' ? Date.parse(v.resets_at) : NaN
    return [{ kind, status: 'allowed', percent: v.utilization, ...(t > 0 ? { resetsAt: t } : {}), ...(label ? { label } : {}) }]
  }
  return Object.entries(rl).flatMap(([k, v]) => k === 'model_scoped' && Array.isArray(v)
    ? v.flatMap((m: any, n) => one(`model_scoped_${n}`, m, typeof m?.display_name === 'string' ? `Weekly ${m.display_name}` : undefined))
    : one(k, v))
}
const usageRun = (bin: string): Promise<ClaudePlanWindow[]> => new Promise((resolve) => {
  if (offline()) return resolve([])
  const proc = spawn(bin, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--tools', '', '--setting-sources', ''], { cwd: tmpdir(), env: cliEnv() as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'ignore'] })
  let buf = ''
  const done = (w: ClaudePlanWindow[]) => { clearTimeout(timer); try { proc.kill() } catch {} resolve(w) }
  const timer = setTimeout(() => done([]), 10_000)
  proc.on('error', () => done([]))
  proc.on('exit', () => done([]))
  proc.stdout!.on('data', (d) => {
    buf += d
    for (const l of buf.split('\n').slice(0, -1)) {
      try { const j = JSON.parse(l); if (j.type === 'control_response' && j.response?.request_id === 'usage') return done(parseUsage(j.response.response)) } catch {}
    }
    buf = buf.slice(buf.lastIndexOf('\n') + 1)
  })
  proc.stdin!.on('error', () => {})
  proc.stdin!.write(`${JSON.stringify({ type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage', skip_behaviors: true } })}\n`)
})
let usage: { at: number; w: ClaudePlanWindow[] } | undefined
let usageRefreshing: Promise<void> | undefined
const refreshUsage = (bin: string): Promise<void> => (usageRefreshing ??= usageRun(bin).then((w) => { usage = { at: Date.now(), w } }).finally(() => { usageRefreshing = undefined }))
const liveWindows = (): ClaudePlanWindow[] => (usage?.w.length ? usage.w : [...windows.values()])
  .filter((w) => !w.resetsAt || w.resetsAt > Date.now()) // a window past its reset has started over: its old number is wrong
/** Forget the cached answer (a sign-in just ended) so the next check asks the CLI again. */
export function invalidateStatus(): void { raw = undefined; authBad = false; engineChanged() }
export function resetStatus(): void { windows.clear(); usage = undefined; usageRefreshing = undefined; raw = undefined; lastBin = undefined; refreshing = undefined; seenOk = false; authBad = false }

const word = (v: unknown): string | undefined => (typeof v === 'string' && /^[\w .-]{1,32}$/.test(v) ? v : undefined) // a plain label, never anything that could carry a token or address
const run = (bin: string, args: string[]): Promise<{ code: number | null | string; out: string }> =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout: 8000, env: cliEnv() as NodeJS.ProcessEnv, maxBuffer: 256 * 1024 }, (err, stdout) => {
      resolve({ code: err ? ((err as NodeJS.ErrnoException).code ?? 1) : 0, out: String(stdout ?? '') }) // exit 1 (signed out) still prints its JSON
    })
  })

async function fetchRaw(bin: string): Promise<Raw> {
  if (offline()) return { at: Date.now(), installed: false, loggedIn: false } // sealed server: never runs the owner's claude
  const st = await run(bin, ['auth', 'status', '--json'])
  if (st.code === 'ENOENT' || st.code === 'EACCES') return { at: Date.now(), installed: false, loggedIn: false }
  let loggedIn = false
  let method: string | undefined
  let plan: string | undefined
  try {
    const j = JSON.parse(st.out) // only these three fields are ever read; the rest holds an address
    loggedIn = j.loggedIn === true
    method = word(j.authMethod)
    plan = word(j.subscriptionType)
  } catch { if (raw?.installed) return raw } // an unreadable answer (timeout, swap, crash) is unknown, not signed out: keep the last one, `at` unchanged so the next check retries
  const v = await run(bin, ['--version'])
  return { at: Date.now(), installed: true, loggedIn, method, plan, version: /\d+\.\d+\.\d+/.exec(v.out)?.[0] }
}

function derive(ctx: Ctx, r: Raw | undefined): ClaudePlanStatus {
  const cfg = planConfig(ctx)
  if (!r) return { state: 'not_installed', ...cfg }
  const state: ClaudePlanStatus['state'] = !r.installed ? 'not_installed' : !r.loggedIn ? (seenOk ? 'expired' : 'signed_out') : authBad ? 'expired' : 'signed_in'
  return { state, ...(r.plan ? { plan: r.plan } : {}), ...(r.method ? { method: r.method } : {}), ...(r.version ? { version: r.version } : {}), ...(state === 'signed_in' && liveWindows().length ? { windows: liveWindows() } : {}), ...cfg }
}

let lastBin: string | undefined // resolving the binary can shell out, so a stale refresh reuses the last answer
function refresh(bin: string): Promise<void> {
  lastBin = bin
  return (refreshing ??= fetchRaw(bin).then((r) => { raw = r }).catch(() => {}).finally(() => { refreshing = undefined }))
}

/** Cached 60s; a stale value is returned while a refresh runs, so only the very first call waits. */
export async function claudeStatus(ctx: Ctx, bin: string = defaultBin()): Promise<ClaudePlanStatus> {
  if (!raw) await refresh(bin)
  else if (Date.now() - raw.at > TTL) void refresh(bin)
  const st = derive(ctx, raw)
  if (st.state === 'signed_in') { // the first look waits (the card needs it); after that a stale answer is served while one refreshes
    if (!usage) await refreshUsage(bin)
    else if (Date.now() - usage.at > TTL) void refreshUsage(bin)
    return derive(ctx, raw)
  }
  return st
}

/** Whatever is cached, right now; undefined until the first check finishes (which this starts). For `/health`, which must never wait. */
export function cachedStatus(ctx: Ctx, bin?: string): ClaudePlanStatus | undefined {
  if (!raw || Date.now() - raw.at > TTL) void refresh(bin ?? lastBin ?? defaultBin())
  return raw ? derive(ctx, raw) : undefined
}
