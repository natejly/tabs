import { readdirSync, readFileSync, statSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { CredentialResponse } from '@tabs/protocol'
import { isPairableUrl } from '@tabs/protocol/joinlink'
import { machineOf } from '@tabs/protocol/proof'
import { describeError } from './errors.js'
import { writePrivateText } from './state.js'

/** A server this computer joined as a computer (`tabs-daemon join`): its address and this computer's own device token there. */
/** `source: 'desktop'`: handed over by the Tabs app on this computer (its stored device token); the app owns and prunes these entries. `also`: the server's other addresses the app knows; the token goes to one of them only once it proved itself. `was`: addresses taken off it, never connected to; what runs here for it may be filed under one. `id`: the app's own entry for it. `joinedAt`: when the owner joined it in the terminal. `machineId`: which computer it is on, as it first said (learnMachine). */
export interface ServerEntry { url: string; deviceToken: string; label?: string; source?: 'desktop'; id?: string; also?: string[]; was?: string[]; joinedAt?: number; machineId?: string }

export const serversFile = (root: string): string => join(root, 'daemon-servers.json')
/** Same server regardless of a trailing slash or host case. */
export const urlKey = (url: string): string => { try { const u = new URL(url); return u.origin + u.pathname.replace(/\/+$/, '') } catch { return url } }

/** To compare servers: the names of loopback are one address. */
export const serverKey = (url: string): string => urlKey(url).replace(/^(https?:\/\/)(?:127\.0\.0\.1|\[::1\])(?=[:/]|$)/, '$1localhost')
/**
 * Whether two are one server, and how surely (3 to 1; 0: no): the app's entry ids decide when both have one, else the same token (`key`: its fingerprint), else the same own address.
 * An address one only lists as another way in says nothing: a tunnel's port, or a number, is another server's later.
 */
export const sameServer = (a: Identity, b: Identity): number => (a.id && b.id ? (a.id === b.id ? 3 : 0) : a.key && a.key === b.key ? 2 : serverKey(a.url) === serverKey(b.url) ? 1 : 0)
interface Identity { url: string; id?: string; key?: string }

const readList = (root: string): unknown[] => { try { const raw: unknown = JSON.parse(readFileSync(serversFile(root), 'utf8')); return Array.isArray(raw) ? raw : [] } catch { return [] } }
const isEntry = (e: unknown): e is ServerEntry => { const x = e as Partial<ServerEntry> | null; return typeof x?.url === 'string' && typeof x.deviceToken === 'string' && !!x.url && !!x.deviceToken }

/** Junk entries are skipped; a missing or corrupt file is an empty list (the daemon still serves its own server). One address can be there with two tokens (joined in the terminal, and again in the app): the server says which one it knows. */
export function loadServers(root: string): ServerEntry[] {
  const seen = new Set<string>()
  return readList(root).flatMap((e) => {
    if (!isEntry(e) || seen.has(`${urlKey(e.url)}\n${e.deviceToken}`)) return []
    seen.add(`${urlKey(e.url)}\n${e.deviceToken}`)
    const urls = (v: unknown): string[] => (Array.isArray(v) ? v.filter((u): u is string => typeof u === 'string' && isPairableUrl(u) && urlKey(u) !== urlKey(e.url)).map((u) => u.replace(/\/+$/, '')) : [])
    const also = urls(e.also), was = urls(e.was)
    return [{ url: e.url.replace(/\/+$/, ''), deviceToken: e.deviceToken, ...(typeof e.label === 'string' && e.label ? { label: e.label } : {}), ...(e.source === 'desktop' ? { source: 'desktop' as const } : {}), ...(typeof e.id === 'string' && e.id ? { id: e.id } : {}), ...(also.length ? { also } : {}), ...(was.length ? { was } : {}), ...(typeof e.joinedAt === 'number' ? { joinedAt: e.joinedAt } : {}), ...(typeof e.machineId === 'string' && e.machineId ? { machineId: e.machineId } : {}) }]
  })
}

/** Why the list may not be written over: it is there but cannot be read, and it may hold other servers' tokens. */
export function serversFileError(root: string): string | undefined {
  try { if (!Array.isArray(JSON.parse(readFileSync(serversFile(root), 'utf8')))) return `${serversFile(root)} is not a list` } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return `${serversFile(root)} cannot be read: ${(e as Error).message}` }
  return undefined
}

/** Adds the server, or replaces its token (each of them) when the address is already there. Atomic, 0600. */
export function saveServer(root: string, e: ServerEntry): ServerEntry[] {
  const bad = serversFileError(root)
  if (bad) throw new Error(bad)
  writePrivateText(serversFile(root), JSON.stringify([...readList(root).filter((x) => !isEntry(x) || urlKey(x.url) !== urlKey(e.url)), e], null, 2)) // an element that is not an entry stays: a mistyped key still holds a token
  return loadServers(root)
}

/** Removes the server (any spelling of its address). One joined by hand at another address too (it moved) stays joined there and remembers this one. Returns the entry that went, or undefined when it was not there. */
export function removeServer(root: string, url: string): ServerEntry | undefined {
  const all = loadServers(root).filter((x) => urlKey(x.url) === urlKey(url))
  const was = (x: ServerEntry): string[] => (x.source === 'desktop' ? [] : all.filter((e) => e.deviceToken === x.deviceToken).flatMap((e) => [e.url, ...(e.was ?? [])]))
  if (all.length) writePrivateText(serversFile(root), JSON.stringify(readList(root).flatMap((x) => (!isEntry(x) ? [x] : urlKey(x.url) === urlKey(url) ? [] : was(x).length ? [{ ...x, was: [...new Set([...(x.was ?? []), ...was(x)])] }] : [x])), null, 2))
  return all[0]
}

/** The owner joined with this pairing again, at whichever address: what was ended here before that is over (ended.ts). */
export function joinedNow(root: string, token: string): void {
  writePrivateText(serversFile(root), JSON.stringify(readList(root).map((x) => (isEntry(x) && x.deviceToken === token ? { ...x, joinedAt: Date.now() } : x)), null, 2))
}

/** The servers, each one joined in the terminal with when that was. A version from before that was kept wrote the file at each join, so an end from before that is not about it. */
export function datedServers(root: string): ServerEntry[] {
  const l = readList(root), undated = (x: unknown): x is ServerEntry => isEntry(x) && x.source !== 'desktop' && typeof x.joinedAt !== 'number'
  if (l.some(undated)) {
    const joinedAt = Math.ceil(statSync(serversFile(root)).mtimeMs) + 20 // the clock of files is a little behind
    writePrivateText(serversFile(root), JSON.stringify(l.map((x) => (undated(x) ? { ...x, joinedAt } : x)), null, 2))
  }
  return loadServers(root)
}

/** Keeps which computer the server of this pairing is on, asked while it is joined or connected at `at`. The first answer stays: once the owner has ended that computer's access here, its server is not the one to say who it is. */
export async function learnMachine(root: string, e: ServerEntry, at: string, f: typeof fetch = fetch): Promise<void> {
  const said = e.machineId ? undefined : await machineOf(at, e.deviceToken, f)
  if (!said || serversFileError(root)) return
  const l = readList(root), its = (x: unknown): x is ServerEntry => isEntry(x) && x.deviceToken === e.deviceToken, id = l.filter(its).find((x) => x.machineId)?.machineId ?? said
  if (l.some((x) => its(x) && !x.machineId)) writePrivateText(serversFile(root), JSON.stringify(l.map((x) => (its(x) ? { ...x, machineId: id } : x)), null, 2))
}

/** A code replaced this pairing: one joined by hand goes on with the new token at every address it is at. The app sees to its own. */
export function newToken(root: string, old: string, token: string): void {
  writePrivateText(serversFile(root), JSON.stringify(readList(root).map((x) => (isEntry(x) && x.deviceToken === old && x.source !== 'desktop' ? { ...x, deviceToken: token, joinedAt: Date.now() } : x)), null, 2))
}

/** Takes these pairings out, at every address they are at. */
export function dropServers(root: string, tokens: ReadonlySet<string>): void {
  writePrivateText(serversFile(root), JSON.stringify(readList(root).filter((x) => !isEntry(x) || !tokens.has(x.deviceToken)), null, 2))
}

/** When the app last put a settings.json aside that it could not read (<file>.corrupt-<ts>, desktop jsonFile.ts) and started a new list; 0: never. */
export function listLostAt(root: string): number {
  try { return Math.max(0, ...readdirSync(root).map((n) => Number(/^settings\.json\.corrupt-(\d+)$/.exec(n)?.[1] ?? 0))) } catch { return 0 }
}

interface AppEntry { id?: unknown; kind?: unknown; url?: unknown; token?: unknown; routes?: unknown; was?: unknown; noServe?: unknown; letIn?: unknown; pairedAt?: unknown; machineId?: unknown }
/** The app's list of servers (settings.json). Undefined: it has none yet. Throws when it cannot be read. */
function appList(root: string): { list?: AppEntry[]; old?: unknown } {
  let s: { backends?: unknown; remoteServer?: { url?: unknown } | null } | null = {}
  try { s = JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8')) as typeof s } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  return Array.isArray(s?.backends) ? { list: (s.backends as (AppEntry | null)[]).filter((b): b is AppEntry => !!b && b.kind !== 'local') } : { old: s?.remoteServer?.url }
}

/** What the app's list says about a server it handed over: when the owner last said by hand that it may run things here (0: did not; what an older version left goes by when it was paired, and has no id here), and which computer it is on. */
export function appSays(root: string, e: ServerEntry): { letIn: number; machineId?: string } {
  let b: AppEntry | undefined
  try { b = appList(root).list?.find((x) => (e.id ? x.id === e.id : x.token === e.deviceToken)) } catch { /* not readable: nothing said */ }
  const [letIn = 0] = [b?.letIn, b?.pairedAt].filter((x) => typeof x === 'number')
  return { letIn, ...(typeof b?.machineId === 'string' && b.machineId ? { machineId: b.machineId } : {}) }
}

/** The app's own entry for a pairing (by its token) or for what is filed under an id: that id, and the token's fingerprint. A server listed twice goes by the first. Undefined: not in its list. */
export function appEntry(root: string): (by: { id?: string; token?: string }) => { id: string; key: string } | undefined {
  let app: { id: string; token: string }[] | undefined
  try { app = appList(root).list?.filter((b): b is { id: string; token: string } => typeof b.id === 'string' && typeof b.token === 'string' && !!b.token) } catch { /* the ids stand as they are */ }
  return ({ id, token }) => {
    if (!app) return id ? { id, key: '' } : undefined
    const t = app.some((b) => b.token === token) ? token : app.find((b) => b.id === id)?.token, b = t && app.find((x) => x.token === t)
    return b ? { id: b.id, key: tokenKey(b.token) } : undefined
  }
}

/** A server, or something that runs here for one: the app's entry (`id`) when known, its address, and when the app last listed it (or it was started). `own`: a connection; one that only lists that address as another way in does not speak for it. */
export interface Served { id?: string; url: string; at?: number; own?: boolean }

/**
 * Whether the owner lets a server run things here, reachable or not. `refused`: entries whose server removed this computer.
 * - A list that cannot be read stops nothing, nor does one that was lost: what was served before that goes on.
 * - Its entry in the app's list (settings.json) says so, by id. One pairing listed twice: a no at either counts, unless it was made in the terminal.
 * - Without an id: joined in the terminal at that address (or once there, for what runs here), it may. Else (filed by an older version) the entry that has the address as its own decides, before one that only lists it, before one it was taken off; between equals a no wins.
 */
export function serveRules(root: string, refused: ReadonlySet<string> = new Set()): (s: Served) => boolean {
  if (serversFileError(root)) return () => true
  let app: ReturnType<typeof appList>
  try { app = appList(root) } catch { return () => true }
  const file = loadServers(root), hand = file.filter((e) => e.source !== 'desktop'), lost = listLostAt(root)
  const list: AppEntry[] = app.list ?? [{ url: app.old }, ...file.filter((e) => e.source === 'desktop').map((e) => ({ url: e.url, routes: e.also, was: e.was }))] // no list yet: an app from before it
  const ok = (b: AppEntry): boolean => !(typeof b.id === 'string' && refused.has(b.id)) && (b.noServe !== true || hand.some((e) => e.deviceToken === b.token))
  const may = (b: AppEntry): boolean => list.every((x) => (x !== b && (!b.token || x.token !== b.token)) || ok(x))
  const rank = (b: AppEntry, k: string): number => [b.url, b.routes, b.was].findIndex((v) => (Array.isArray(v) ? v : [v]).some((u) => typeof u === 'string' && serverKey(u) === k))
  return ({ id, url, own, at = Infinity }) => {
    const k = serverKey(url)
    if (id !== undefined && app.list) { const b = list.find((x) => x.id === id); return b ? may(b) : at <= lost }
    if (hand.some((e) => serverKey(e.url) === k || (!own && e.was?.some((u) => serverKey(u) === k)))) return true
    const hits = list.map((b) => ({ b, r: rank(b, k) })).filter(({ r }) => (own ? r === 0 : r >= 0)), best = Math.min(...hits.map(({ r }) => r))
    return hits.length ? hits.every(({ b, r }) => r !== best || may(b)) : at <= lost
  }
}

export const LOCAL = 'local' // the app's own id for this computer's server
/** `serveRules` for what runs here (a coding session's registry record). `own`: this computer's server; one filed under a local address by an older version may be its own, so it is left. */
export function mayRunOn(root: string, refused?: ReadonlySet<string>, own = 'http://localhost'): (r: { bid?: string; srv: string; at: number }) => boolean {
  const may = serveRules(root, refused)
  return ({ bid, srv, at }) => bid === LOCAL || (!bid && (serverKey(srv) === serverKey(own) || /^https?:\/\/localhost(?=[:/]|$)/.test(serverKey(srv)))) || may({ ...(bid ? { id: bid } : {}), url: srv, at })
}

/** Short fingerprint of a token: a re-join that swaps the token for the same address reconnects (never the token itself in logs or specs). */
export const tokenKey = (token: string): string => createHash('sha256').update(token).digest('hex').slice(0, 16)

export type DeviceCheck =
  | { ok: true; deviceId?: string; online?: boolean; /** That sign-in was made without a code. */ alone?: true }
  | { ok: false; status?: number; error: string }

/** What the server thinks of this device token (GET /api/devices/me). Using it also slides the token's idle expiry, so a daemon that never re-mints stays paired. */
export async function checkDevice(url: string, token: string, f: typeof fetch = fetch): Promise<DeviceCheck> {
  try {
    const r = await f(url.replace(/\/+$/, '') + '/api/devices/me', { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) })
    if (!r.ok) { await r.body?.cancel().catch(() => {}); return { ok: false, status: r.status, error: `HTTP ${r.status}` } }
    const j = (await r.json().catch(() => ({}))) as { deviceId?: string; online?: boolean; alone?: boolean }
    return { ok: true, ...(typeof j.deviceId === 'string' ? { deviceId: j.deviceId } : {}), ...(typeof j.online === 'boolean' ? { online: j.online } : {}), ...(j.alone === true ? { alone: true as const } : {}) }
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
