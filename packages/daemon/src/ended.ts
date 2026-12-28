import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { endedAt, type Access } from '@tabs/protocol/access'
import { provenAddress, smallJson } from '@tabs/protocol/proof'
import { ownServer } from './linkoffer.js'
import { appSays, loadServers, tokenKey, type ServerEntry } from './servers.js'

// The owner ends a computer's access to this one's server: its server then runs nothing here either. The app sees to the servers in its own list while it is open; this holds with no app, and for one joined in the terminal.

const hosts = (e: ServerEntry): string[] => [e.url, ...(e.also ?? [])].flatMap((u) => { try { return [new URL(u).hostname.toLowerCase()] } catch { return [] } })
/** Which computer the server of an entry says it is on. It says so to a paired device only. */
async function machineOf(e: ServerEntry, f: typeof fetch): Promise<string | undefined> {
  try {
    const at = await provenAddress([e.url, ...(e.also ?? [])], e.deviceToken, undefined, f)
    const r = await f(`${at}/api/devices/me`, { redirect: 'error', headers: { authorization: `Bearer ${e.deviceToken}` }, signal: AbortSignal.timeout(5000) })
    const id = r.ok ? ((await smallJson(r)) as { server?: unknown } | null)?.server : undefined
    return typeof id === 'string' && id ? id : undefined
  } catch { return undefined }
}
const known = new Map<string, string>() // by token: it does not change

/** The servers in daemon-servers.json whose computer lost its access here after the owner joined it. Throws while this computer's own server does not answer. */
export async function endedServers(root: string, urls: readonly string[], f: typeof fetch = fetch): Promise<ServerEntry[]> {
  const all = loadServers(root)
  if (!all.length || !existsSync(join(root, 'server.json'))) return []
  const at = await ownServer(root, urls, f), token = (JSON.parse(readFileSync(join(root, 'server.json'), 'utf8')) as { token: string }).token
  const r = await f(`${at}/api/devices/pair/tailnet`, { redirect: 'error', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) })
  const said = r.ok ? ((await r.json()) as Partial<Access> | null) : null, here = { revoked: said?.revoked ?? [], revokedAt: said?.revokedAt ?? [], inside: said?.inside ?? [] }
  if (!here.revoked.length) return []
  const app = all.map((e) => (e.source === 'desktop' ? appSays(root, e.id) : undefined))
  const ids = await Promise.all(all.map(async (e, i) => { const k = tokenKey(e.deviceToken), id = app[i]?.machineId ?? known.get(k) ?? (await machineOf(e, f)); if (id) known.set(k, id); return id }))
  return all.filter((e, i) => {
    const id = ids[i], shared = !!id && all.some((x, j) => ids[j] === id && x.deviceToken !== e.deviceToken)
    const ended = endedAt({ machineId: id ?? '-', hosts: hosts(e), shared }, here) // not said: what else ended at its address may be only a link
    return ended !== undefined && ended > Math.max(app[i]?.letIn ?? 0, e.joinedAt ?? 0) // the owner said yes again since
  })
}
