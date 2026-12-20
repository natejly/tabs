import type { CursorSdkStatus } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { NOT_INSTALLED, once, resolveSdk, SIGNED_OUT } from './cli.js'

interface Raw { at: number; installed: boolean; version?: string; signedIn?: boolean; email?: string; models?: { id: string; label: string }[]; error?: string }
const TTL = 60_000
let raw: Raw | undefined
let refreshing: Promise<void> | undefined
export const resetStatus = (): void => { raw = undefined; refreshing = undefined }

/** One short-lived worker asks the SDK who is signed in and which models it offers (`Cursor.auth.status()` never returns the key). No run, no model call, no file of ours reads a credential. */
async function probe(): Promise<Raw> {
  if (!resolveSdk()) return { at: Date.now(), installed: false }
  try {
    const m = await once('status')
    const version = typeof m.version === 'string' ? { version: m.version } : {}
    if (m.ev !== 'status') return { at: Date.now(), installed: true, error: String(m.message || 'Cursor could not be checked').slice(0, 200) }
    if (m.installed === false) return { at: Date.now(), installed: false }
    if (typeof m.error === 'string') return { at: Date.now(), installed: true, ...version, error: m.error.slice(0, 200) }
    const models = Array.isArray(m.models) ? m.models.flatMap((x: any) => (x && typeof x.id === 'string' ? [{ id: x.id, label: typeof x.label === 'string' ? x.label : x.id }] : [])) : []
    return { at: Date.now(), installed: true, ...version, signedIn: m.signedIn === true, ...(typeof m.email === 'string' ? { email: m.email } : {}), models }
  } catch (e) { return { at: Date.now(), installed: true, error: e instanceof Error ? e.message.slice(0, 200) : 'Cursor could not be checked' } }
}

function derive(ctx: Ctx, r: Raw | undefined): CursorSdkStatus {
  const base = { enabled: !ctx.plugins.isOff('cursor-engine'), enforcesAsk: false, models: [] as CursorSdkStatus['models'] }
  if (!r) return { state: 'ready', ...base } // not looked at yet
  const more = r.version ? { version: r.version } : {}
  if (!r.installed) return { state: 'not_installed', hint: NOT_INSTALLED, ...base }
  if (r.error) return { state: 'error', hint: r.error, ...more, ...base }
  if (!r.signedIn) return { state: 'signed_out', hint: SIGNED_OUT, ...more, ...base }
  return { state: 'ready', ...more, ...(r.email ? { email: r.email } : {}), ...base, models: r.models ?? [] }
}

const refresh = (): Promise<void> => (refreshing ??= probe().then((r) => { raw = r }).catch(() => {}).finally(() => { refreshing = undefined }))
/** Cached 60 s; a stale value is returned while a refresh runs, so only the first call waits. */
export async function cursorStatus(ctx: Ctx, fresh = false): Promise<CursorSdkStatus> {
  if (fresh || !raw) { if (fresh) raw = undefined; await refresh() } else if (Date.now() - raw.at > TTL) void refresh()
  return derive(ctx, raw)
}
