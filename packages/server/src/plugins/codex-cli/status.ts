import os from 'node:os'
import type { CodexStatus, PlanWindow } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { codexVersion, forgetCodexLookup, NOT_INSTALLED, resolveCodex, SIGNED_OUT, startServer, type Server } from './cli.js'
import type { Listed } from './models.js'
import { handshake, Rpc } from './rpc.js'
import { forgetAccountLimits, latestLimits, parseRateLimits, snapshotOf } from './usage.js'
import { engineChanged } from '../claude-code/clistate.js'

interface Raw { at: number; installed: boolean; version?: string; path?: string; signedIn?: boolean; auth?: 'chatgpt' | 'apiKey'; plan?: string; windows?: PlanWindow[]; models?: Listed[]; error?: string }
const TTL = 60_000
const TOO_OLD = 5 * TTL // past this a stale answer is not served: the caller waits for a fresh one
let raw: Raw | undefined
let refreshing: Promise<void> | undefined
let lastWindows: PlanWindow[] | undefined // survives `fresh` (which drops raw), so a failed read still shows the last bars
export const resetStatus = (): void => { raw = undefined; refreshing = undefined; lastWindows = undefined; forgetAccountLimits(); forgetCodexLookup(); engineChanged() }

/** One short-lived `codex app-server` (read-only calls: who is signed in, which models). Never reads the credentials: only the account type and plan. No model call is made. */
async function probe(): Promise<Raw> {
  const bin = resolveCodex()
  if (!bin) return { at: Date.now(), installed: false }
  const version = await codexVersion(bin)
  const base = { at: Date.now(), installed: true, path: bin, ...(version ? { version } : {}) }
  let server: Server
  try { server = startServer(bin, os.tmpdir(), process.env) } catch (e) { return { ...base, error: e instanceof Error ? e.message.slice(0, 200) : 'Codex could not be checked' } }
  try {
    const rpc = new Rpc(server)
    void server.exited.then(() => rpc.failAll(new Error('Codex exited')))
    await handshake(rpc, '1')
    const a = (await rpc.request<{ account: { type: string; planType?: string } | null }>('account/read', {}, 15_000)).account
    const models = ((await rpc.request<{ data?: Listed[] }>('model/list', {}, 15_000).catch(() => ({ data: [] }))).data ?? []).filter((m) => !m.hidden)
    // the plan's usage windows: a read-only account call, no model turn, so it spends nothing; a failure just means no bars
    // a failed read keeps the last windows (stale beats none), and the probe's own `at` stays honest about it
    const read = a?.type === 'chatgpt' ? await rpc.request<unknown>('account/rateLimits/read', {}, 10_000).then((r) => (snapshotOf(r) ? parseRateLimits(r) : undefined), () => undefined) : []
    const windows = read ?? lastWindows ?? []
    lastWindows = windows
    return { ...base, signedIn: !!a, ...(a && (a.type === 'chatgpt' || a.type === 'apiKey') ? { auth: a.type } : {}), ...(a?.planType ? { plan: a.planType } : {}), ...(windows.length ? { windows } : {}), models }
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message.slice(0, 200) : 'Codex could not be checked' }
  } finally { server.kill() }
}

const homeAuth = new Map<string, { at: number; auth?: 'chatgpt' | 'apiKey' }>()
/** The sign-in type of one engine account (its own CODEX_HOME): the global probe reads the default account only. Unreadable = undefined, which callers treat as attended. */
export async function authOfHome(home: string): Promise<'chatgpt' | 'apiKey' | undefined> {
  const hit = homeAuth.get(home)
  if (hit && Date.now() - hit.at < TTL) return hit.auth
  const bin = resolveCodex()
  let auth: 'chatgpt' | 'apiKey' | undefined
  if (bin) {
    let server: Server | undefined
    try {
      server = startServer(bin, os.tmpdir(), process.env, { home })
      const rpc = new Rpc(server)
      void server.exited.then(() => rpc.failAll(new Error('Codex exited')))
      await handshake(rpc, '1')
      const a = (await rpc.request<{ account: { type: string } | null }>('account/read', {}, 15_000)).account
      if (a?.type === 'chatgpt' || a?.type === 'apiKey') auth = a.type
    } catch { auth = undefined } finally { server?.kill() }
  }
  homeAuth.set(home, { at: Date.now(), auth })
  return auth
}

function derive(ctx: Ctx, r: Raw | undefined): CodexStatus {
  const base = { enabled: !ctx.plugins.isOff('codex-cli'), models: [] as CodexStatus['models'] }
  if (!r) return { state: 'ready', ...base } // not looked at yet
  const more = { ...(r.version ? { version: r.version } : {}), ...(r.path ? { path: r.path } : {}) }
  if (!r.installed) return { state: 'not_installed', hint: NOT_INSTALLED, ...base }
  if (r.error) return { state: 'error', hint: r.error, ...more, ...base }
  if (!r.signedIn) return { state: 'signed_out', hint: SIGNED_OUT, ...more, ...base }
  const seen = latestLimits() // a turn's own `account/rateLimits/updated` is newer than the last probe
  const live = (seen && seen.at > r.at && seen.windows.length ? seen.windows : r.windows ?? []).filter((w) => !w.resetsAt || w.resetsAt > Date.now()) // a window past its reset has started over: its old number is wrong
  return { state: 'ready', ...more, ...(r.auth ? { auth: r.auth } : {}), ...(r.plan ? { plan: r.plan } : {}), ...(live.length ? { windows: live } : {}), ...base, models: (r.models ?? []).map((m) => ({ id: m.id, label: m.displayName || m.id, ...(m.isDefault ? { isDefault: true } : {}) })) }
}

const refresh = (): Promise<void> => (refreshing ??= probe().then((r) => { raw = r }).catch(() => {}).finally(() => { refreshing = undefined }))
/** Cached 60 s; a stale value is returned while a refresh runs (the next poll gets the new one), unless it is over 5 minutes old: then the call waits. */
export async function codexStatus(ctx: Ctx, fresh = false): Promise<CodexStatus> {
  if (fresh || !raw) { if (fresh) raw = undefined; await refresh() } else if (Date.now() - raw.at > TOO_OLD) { await refresh() } else if (Date.now() - raw.at > TTL) void refresh()
  return derive(ctx, raw)
}
