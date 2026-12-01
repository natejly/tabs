import { execFile } from 'node:child_process'
import type { ClaudePlanStatus, ClaudePlanWindow } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { forgetModels } from '../../providers/keys.js'
import { resolveClaudeCli } from '../claude-code/cli.js'
import { cliEnv } from './client.js'
import { offline } from '../../offline.js'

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
    ...(typeof i.utilization === 'number' && Number.isFinite(i.utilization) ? { utilization: i.utilization } : {}),
    ...(t > 0 ? { resetsAt: t < 1e12 ? t * 1000 : t } : {}),
  })
}
const liveWindows = (): ClaudePlanWindow[] => [...windows.values()].filter((w) => !w.resetsAt || w.resetsAt > Date.now()) // a window past its reset has started over: its old number is wrong
/** Forget the cached answer (a sign-in just ended) so the next check asks the CLI again. */
export function invalidateStatus(): void { raw = undefined; authBad = false }
export function resetStatus(): void { windows.clear(); raw = undefined; lastBin = undefined; refreshing = undefined; seenOk = false; authBad = false }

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
  return derive(ctx, raw)
}

/** Whatever is cached, right now; undefined until the first check finishes (which this starts). For `/health`, which must never wait. */
export function cachedStatus(ctx: Ctx, bin?: string): ClaudePlanStatus | undefined {
  if (!raw || Date.now() - raw.at > TTL) void refresh(bin ?? lastBin ?? defaultBin())
  return raw ? derive(ctx, raw) : undefined
}
