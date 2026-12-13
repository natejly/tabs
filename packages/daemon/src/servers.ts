import { readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { CredentialResponse } from '@boathouse/protocol'
import { describeError } from './errors.js'
import { writePrivateText } from './state.js'

/** A server this computer joined as a computer (`boathouse-daemon join`): its address and this computer's own device token there. */
/** `source: 'desktop'`: handed over by the Tabs app on this computer (its stored device token); the app owns and prunes these entries. */
export interface ServerEntry { url: string; deviceToken: string; label?: string; source?: 'desktop' }

export const serversFile = (root: string): string => join(root, 'daemon-servers.json')
/** Same server regardless of a trailing slash or host case. */
export const urlKey = (url: string): string => { try { const u = new URL(url); return u.origin + u.pathname.replace(/\/+$/, '') } catch { return url } }

/** Junk entries are dropped; a missing or corrupt file is an empty list (the daemon still serves its own server). */
export function loadServers(root: string): ServerEntry[] {
  let raw: unknown
  try { raw = JSON.parse(readFileSync(serversFile(root), 'utf8')) } catch { return [] }
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  return raw.flatMap((e: Partial<ServerEntry>) => {
    if (typeof e?.url !== 'string' || typeof e.deviceToken !== 'string' || !e.url || !e.deviceToken || seen.has(urlKey(e.url))) return []
    seen.add(urlKey(e.url))
    return [{ url: e.url.replace(/\/+$/, ''), deviceToken: e.deviceToken, ...(typeof e.label === 'string' && e.label ? { label: e.label } : {}), ...(e.source === 'desktop' ? { source: 'desktop' as const } : {}) }]
  })
}

/** Adds the server, or replaces its token when the address is already there. Atomic, 0600. */
export function saveServer(root: string, e: ServerEntry): ServerEntry[] {
  const next = [...loadServers(root).filter((x) => urlKey(x.url) !== urlKey(e.url)), e]
  writePrivateText(serversFile(root), JSON.stringify(next, null, 2))
  return next
}

/** Removes the server (any spelling of its address). Returns the entry that went, or undefined when it was not there. */
export function removeServer(root: string, url: string): ServerEntry | undefined {
  const all = loadServers(root)
  const gone = all.find((x) => urlKey(x.url) === urlKey(url))
  if (gone) writePrivateText(serversFile(root), JSON.stringify(all.filter((x) => x !== gone), null, 2))
  return gone
}

/** Short fingerprint of a token: a re-join that swaps the token for the same address reconnects (never the token itself in logs or specs). */
export const tokenKey = (token: string): string => createHash('sha256').update(token).digest('hex').slice(0, 16)

export type DeviceCheck =
  | { ok: true; deviceId?: string; online?: boolean }
  | { ok: false; status?: number; error: string }

/** What the server thinks of this device token (GET /api/devices/me). Using it also slides the token's idle expiry, so a daemon that never re-mints stays paired. */
export async function checkDevice(url: string, token: string, f: typeof fetch = fetch): Promise<DeviceCheck> {
  try {
    const r = await f(url.replace(/\/+$/, '') + '/api/devices/me', { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) })
    if (!r.ok) { await r.body?.cancel().catch(() => {}); return { ok: false, status: r.status, error: `HTTP ${r.status}` } }
    const j = (await r.json().catch(() => ({}))) as { deviceId?: string; online?: boolean }
    return { ok: true, ...(typeof j.deviceId === 'string' ? { deviceId: j.deviceId } : {}), ...(typeof j.online === 'boolean' ? { online: j.online } : {}) }
  } catch (e) { return { ok: false, error: describeError(e) } }
}

/** The server's view of this computer in one phrase (`list` and `status`). */
export function describeCheck(c: DeviceCheck): string {
  if (c.ok) return c.online === undefined ? 'accepts this computer' : c.online ? 'lists this computer as online' : 'accepts this computer, shows it offline'
  if (c.status === 401 || c.status === 403) return 'no longer accepts this computer: join again with a new code'
  return `unreachable (${c.error})`
}

/** A device may mint only its own credential (the server checks the id), so this works with the device token alone. */
export async function mintCredential(url: string, token: string, machineId: string, label = hostname(), f: typeof fetch = fetch): Promise<string> {
  let r: Response
  try {
    r = await f(url.replace(/\/+$/, '') + '/api/uc/credential', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ machineId, label }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (e) { throw new Error(`credential mint failed: ${describeError(e)}`) }
  if (!r.ok) throw Object.assign(new Error(`credential mint failed: HTTP ${r.status}`), { status: r.status })
  return ((await r.json()) as CredentialResponse).credential
}
