import os from 'node:os'
import type { CodexStatus, PlanWindow } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { codexVersion, forgetCodexLookup, NOT_INSTALLED, resolveCodex, SIGNED_OUT, startServer, type Server } from './cli.js'
import type { Listed } from './models.js'
import { handshake, Rpc } from './rpc.js'
import { parseRateLimits } from './usage.js'
import { engineChanged } from '../claude-code/clistate.js'

interface Raw { at: number; installed: boolean; version?: string; path?: string; signedIn?: boolean; auth?: 'chatgpt' | 'apiKey'; plan?: string; windows?: PlanWindow[]; models?: Listed[]; error?: string }
const TTL = 60_000
let raw: Raw | undefined
let refreshing: Promise<void> | undefined
export const resetStatus = (): void => { raw = undefined; refreshing = undefined; forgetCodexLookup(); engineChanged() }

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
    const windows = a?.type === 'chatgpt' ? parseRateLimits((await rpc.request<{ rateLimits?: unknown }>('account/rateLimits/read', {}, 10_000).catch(() => ({ rateLimits: undefined }))).rateLimits) : []
    return { ...base, signedIn: !!a, ...(a && (a.type === 'chatgpt' || a.type === 'apiKey') ? { auth: a.type } : {}), ...(a?.planType ? { plan: a.planType } : {}), ...(windows.length ? { windows } : {}), models }
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message.slice(0, 200) : 'Codex could not be checked' }
  } finally { server.kill() }
}

function derive(ctx: Ctx, r: Raw | undefined): CodexStatus {
  const base = { enabled: !ctx.plugins.isOff('codex-cli'), models: [] as CodexStatus['models'] }
  if (!r) return { state: 'ready', ...base } // not looked at yet
  const more = { ...(r.version ? { version: r.version } : {}), ...(r.path ? { path: r.path } : {}) }
  if (!r.installed) return { state: 'not_installed', hint: NOT_INSTALLED, ...base }
  if (r.error) return { state: 'error', hint: r.error, ...more, ...base }
  if (!r.signedIn) return { state: 'signed_out', hint: SIGNED_OUT, ...more, ...base }
  const live = (r.windows ?? []).filter((w) => !w.resetsAt || w.resetsAt > Date.now()) // a window past its reset has started over: its old number is wrong
  return { state: 'ready', ...more, ...(r.auth ? { auth: r.auth } : {}), ...(r.plan ? { plan: r.plan } : {}), ...(live.length ? { windows: live } : {}), ...base, models: (r.models ?? []).map((m) => ({ id: m.id, label: m.displayName || m.id, ...(m.isDefault ? { isDefault: true } : {}) })) }
}

const refresh = (): Promise<void> => (refreshing ??= probe().then((r) => { raw = r }).catch(() => {}).finally(() => { refreshing = undefined }))
/** Cached 60 s; a stale value is returned while a refresh runs, so only the first call waits. */
export async function codexStatus(ctx: Ctx, fresh = false): Promise<CodexStatus> {
  if (fresh || !raw) { if (fresh) raw = undefined; await refresh() } else if (Date.now() - raw.at > TTL) void refresh()
  return derive(ctx, raw)
}
