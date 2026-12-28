import { lookup } from 'node:dns/promises'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Device } from '@tabs/protocol'
import { endedAt, withNames, type Access } from '@tabs/protocol/access'
import { ownServer } from './linkoffer.js'
import { appSays, loadServers, type ServerEntry } from './servers.js'

// The owner ends a computer's access to this one's server: its server then runs nothing here either. The app sees to the servers in its own list while it is open; this holds with no app, and for one joined in the terminal.

const hosts = (e: ServerEntry): string[] => [e.url, ...(e.also ?? [])].flatMap((u) => { try { return [new URL(u).hostname.toLowerCase()] } catch { return [] } })

type Look = (host: string) => Promise<string[]>
const looked = new Map<string, { got: Promise<string[]>; until: number }>()
/** The addresses of a server joined by its name: the list here may have that computer by its address alone. Kept for a minute, as this is asked every few seconds; no answer means none. */
const lookUp: Look = (host) => {
  const had = looked.get(host)
  if (had && had.until > Date.now()) return had.got
  const now = { until: Infinity, got: Promise.resolve<string[]>([]) }
  now.got = lookup(host, { all: true }).then((l) => l.map((a) => a.address), () => []).finally(() => { now.until = Date.now() + 60_000 }) // one at a time for each name: a dead DNS server holds each for long
  looked.set(host, now)
  return now.got
}
const LOOK_MS = 3000
const within = (p: Promise<string[]>): Promise<string[]> => { let t: NodeJS.Timeout; return Promise.race([p, new Promise<string[]>((r) => { t = setTimeout(r, LOOK_MS, []) })]).finally(() => clearTimeout(t)) }

/** The servers in daemon-servers.json whose computer lost its access here after the owner joined it. Throws while this computer's own server does not answer. */
export async function endedServers(root: string, urls: readonly string[], f: typeof fetch = fetch, look: Look = lookUp): Promise<ServerEntry[]> {
  const all = loadServers(root)
  if (!all.length || !existsSync(join(root, 'server.json'))) return []
  const at = await ownServer(root, urls, f), token = (JSON.parse(readFileSync(join(root, 'server.json'), 'utf8')) as { token: string }).token
  const ask = async (path: string): Promise<unknown> => { const r = await f(`${at}/api/devices${path}`, { redirect: 'error', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }); return r.ok ? r.json() : null }
  const said = (await ask('/pair/tailnet')) as Partial<Access> | null
  if (!said || !(said.ended ?? said.revoked)?.length) return []
  const app = all.map((e) => (e.source === 'desktop' ? appSays(root, e.id) : undefined)), ids = all.map((e, i) => e.machineId ?? app[i]?.machineId)
  const names = said.ended ? await Promise.all([...new Set(all.flatMap(hosts))].map(async (h) => [h, ...(await within(look(h)))])) : []
  const here = withNames<Access>({ ...said, revoked: said.revoked ?? [], inside: said.inside ?? [] }, names)
  const over = (now: Access) => all.filter((e, i) => {
    const id = ids[i] ?? (now.ended ? undefined : '-'), shared = !!id && all.some((x, j) => ids[j] === id && x.deviceToken !== e.deviceToken) // an older server does not tell what else ended at an address: it may be only a link
    const ended = endedAt({ ...(id ? { machineId: id } : {}), hosts: hosts(e), shared }, now)
    return ended !== undefined && ended > Math.max(app[i]?.letIn ?? 0, e.joinedAt ?? 0) // the owner said yes again since
  })
  const gone = over(here)
  if (!gone.length || !here.ended) return gone
  const devices = (await ask('')) as Device[] | null // who is in with full control, only now: this is asked every few seconds
  return devices ? over({ ...here, full: devices.filter((d) => d.grant === 'owner' && !d.scope).map((d) => d.id) }) : [] // not known: the next look tells
}
