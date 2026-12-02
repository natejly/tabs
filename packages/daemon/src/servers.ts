import { readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { CredentialResponse } from '@boathouse/protocol'
import { writePrivateText } from './state.js'

/** A server this computer joined as a computer (`pnpm daemon-join`): its address and this computer's own device token there. */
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

/** A device may mint only its own credential (the server checks the id), so this works with the device token alone. */
export async function mintCredential(url: string, token: string, machineId: string, label = hostname(), f: typeof fetch = fetch): Promise<string> {
  const r = await f(url.replace(/\/+$/, '') + '/api/uc/credential', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ machineId, label }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!r.ok) throw Object.assign(new Error(`credential mint failed: HTTP ${r.status}`), { status: r.status })
  return ((await r.json()) as CredentialResponse).credential
}
