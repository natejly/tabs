import { randomUUID } from 'node:crypto'
import type { Backend, BackendView, PairGrant } from '@tabs/protocol'
import { endedAt, oneComputer, type Access } from '@tabs/protocol/access'
import { isPairableUrl } from '@tabs/protocol/joinlink'
// The list of servers this computer is paired to. Pure (no electron, no fs) so it can be unit-tested; local-settings.ts persists it.

export const LOCAL_ID = 'local'

/** What only this app keeps with an entry. */
export interface Entry extends Backend {
  /** When the owner said by hand that its server may run things here. The server here may still have it as revoked, until that computer is back in: a no from before this is no new one. 0: it was added with nobody asked, so any no counts. Absent: when it was paired says it, as an older version kept no more. */
  letIn?: number
  /** `noServe` because its access here was ended: over once the owner lets it in again with a code. Without this it is the owner's own no, which stays. */
  ended?: true
  /** The other direction does not follow by itself: it came from a join link, or its owner is asked there first. */
  oneWay?: true
}

/** What the Mac knows about itself, injected so tests do not depend on the host. */
export interface LocalInfo { url: string; name: string }

interface Raw { backends?: unknown; activeBackendId?: unknown; remoteServer?: { url?: unknown; token?: unknown } | null }

const hostOf = (url: string): string => { try { return new URL(url).host } catch { return url } }
/** Same server regardless of a trailing slash or letter case in the host. */
const keyOf = (url: string): string => { try { const u = new URL(url); return u.origin + u.pathname.replace(/\/+$/, '') } catch { return url } }
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const grantOf = (v: unknown): PairGrant | undefined => (v === 'owner' || v === 'device' ? v : undefined)

const localEntry = (l: LocalInfo, now: number, from?: Partial<Backend>): Backend =>
  ({ id: LOCAL_ID, name: typeof from?.name === 'string' && from.name.trim() ? from.name : l.name, url: l.url, token: '', kind: 'local', pairedAt: num(from?.pairedAt, now), lastUsedAt: num(from?.lastUsedAt, now) })

function clean(b: unknown, now: number): Entry | null {
  const r = b as Partial<Entry> | null
  if (!r || typeof r.id !== 'string' || r.id === LOCAL_ID || typeof r.url !== 'string' || typeof r.token !== 'string' || !r.url || !r.token) return null
  const grant = grantOf(r.grant)
  return { id: r.id, name: typeof r.name === 'string' && r.name.trim() ? r.name : hostOf(r.url), url: r.url, token: r.token, kind: 'remote', pairedAt: num(r.pairedAt, now), lastUsedAt: num(r.lastUsedAt, now), ...(grant && { grant }), ...(r.secrets === true && { secrets: true }), ...(r.noServe === true && { noServe: true }), ...(Array.isArray(r.routes) && r.routes.length && { routes: r.routes.filter((u): u is string => typeof u === 'string') }), ...(Array.isArray(r.was) && r.was.length && { was: r.was.filter((u): u is string => typeof u === 'string').slice(0, MAX_ROUTES) }), ...(r.pinned === true && { pinned: true }), ...(typeof r.machineId === 'string' && r.machineId && { machineId: r.machineId }), ...(typeof r.letIn === 'number' && { letIn: r.letIn }), ...(r.ended === true && { ended: true }), ...(r.oneWay === true && { oneWay: true }) }
}

/**
 * The list as stored: local always first (synthesised when missing, never deletable), junk dropped, ids unique.
 * No `backends` key yet: an old `remoteServer` becomes the first remote entry and the active one (it was in effect), else local is active.
 * `migrated` says the file should be rewritten.
 */
export function readBackends(raw: Raw, l: LocalInfo, now = Date.now(), newId: () => string = () => randomUUID().slice(0, 8)): { backends: Entry[]; activeId: string; migrated: boolean } {
  const stored = Array.isArray(raw.backends) ? (raw.backends as Partial<Backend>[]) : null
  const local = localEntry(l, now, stored?.find((b) => b?.id === LOCAL_ID))
  const seen = new Set([LOCAL_ID])
  const remotes = (stored ?? []).flatMap((b) => { const c = clean(b, now); return c && !seen.has(c.id) && seen.add(c.id) ? [c] : [] })
  let migrated = stored === null
  const old = raw.remoteServer
  if (stored === null && old && typeof old.url === 'string' && typeof old.token === 'string' && old.url && old.token) {
    const id = newId()
    remotes.push({ id, name: hostOf(old.url), url: old.url, token: old.token, kind: 'remote', pairedAt: now, lastUsedAt: now })
    return { backends: [local, ...remotes], activeId: id, migrated: true }
  }
  const backends = [local, ...remotes]
  const want = typeof raw.activeBackendId === 'string' ? raw.activeBackendId : LOCAL_ID
  const activeId = backends.some((b) => b.id === want) ? want : LOCAL_ID
  if (activeId !== want) migrated = true
  return { backends, activeId, migrated }
}

/** The addresses a server is at besides `url` (`also`) and those the owner took off it (`was`): never one that is another server's own. */
export function otherAddresses(b: Backend, all: readonly Backend[], url = b.url): { also?: string[]; was?: string[] } {
  const seen = new Set([url, ...all.filter((x) => x.id !== b.id && (!b.token || x.token !== b.token)).map((x) => x.url)].map(keyOf))
  const rest = (urls: readonly string[]) => urls.filter((u) => isPairableUrl(u) && !seen.has(keyOf(u)) && seen.add(keyOf(u))).map((u) => u.replace(/\/+$/, ''))
  const also = rest([b.url, ...(b.routes ?? [])]), was = rest(b.was ?? [])
  return { ...(also.length && { also }), ...(was.length && { was }) }
}

/** The servers that may run things here, one entry per pairing. One listed twice (the same token) goes by the first, at the addresses of both: a server keeps one credential per computer. A no at either counts. */
export function servable(list: readonly Backend[]): Backend[] {
  return list.flatMap((b) => {
    const twins = b.kind === 'local' ? [b] : list.filter((x) => x.kind === 'remote' && x.token === b.token)
    if (twins[0] !== b || twins.some((x) => x.noServe)) return []
    return twins.length > 1 ? [{ ...b, routes: twins.flatMap((x) => [x.url, ...(x.routes ?? [])]).slice(1) }] : [b]
  })
}

/** What the owner's earlier "no commands here" says about a computer that now offers itself unasked: `no` = it is that one, `unsure` = a refused server may be it: one that never said which computer it is, or one that has this address too. */
export function refusedBefore(list: readonly Backend[], o: { url: string; machineId: string }): 'no' | 'unsure' | undefined {
  const refused = list.filter((b) => b.kind === 'remote' && b.noServe)
  if (refused.some((b) => b.machineId === o.machineId || keyOf(b.url) === keyOf(o.url))) return 'no'
  return refused.some((b) => !b.machineId || [...(b.routes ?? []), ...(b.was ?? [])].some((u) => keyOf(u) === keyOf(o.url))) ? 'unsure' : undefined
}

/** Every name that tells which computer a server is on: its machine id and the hosts of its addresses. */
export const namesOf = (b: Pick<Backend, 'url' | 'routes' | 'machineId'>): string[] => [...(b.machineId ? [b.machineId] : []), ...new Set([b.url, ...(b.routes ?? [])].flatMap((u) => { try { return [new URL(u).hostname.toLowerCase()] } catch { return [] } }))]
/** Another computer in the list has the same machine id (a copied data folder): then only addresses tell the two apart. One server listed twice has one token. */
export const sharesId = (b: Backend, list: readonly Backend[]): boolean => list.some((x) => x.id !== b.id && !!x.machineId && x.machineId === b.machineId && x.token !== b.token)
/** The sign-ins here of the computer that `first` finds one of, by device id: also the others Tailscale gives the same names, as a computer can have several. `inside`: each the device id, then those names (localserving.ts Own). */
const signIns = (inside: readonly string[][], first: (g: readonly string[]) => boolean): string[] => {
  const its = inside.filter(first)
  return inside.filter((g) => its.some((x) => x === g || oneComputer(x.slice(1), g.slice(1)))).map((g) => g[0]!)
}
const hostsOf = (b: Pick<Backend, 'url' | 'routes'>): string[] => namesOf({ url: b.url, routes: b.routes })
/** Those of the computer a server in the list is on. Its machine id is compared with device ids only: a computer chooses its own, and could give another one's address. */
export const signInsOf = (b: Pick<Backend, 'url' | 'routes' | 'machineId'>, inside: readonly string[][]): string[] => signIns(inside, (g) => g[0] === b.machineId || oneComputer(hostsOf(b), g.slice(1)))
export const signInsWith = (id: string, inside: readonly string[][]): string[] => signIns(inside, (g) => g[0] === id)

/** When the access of a computer in the list was ended here (localserving.ts Own); undefined: it was not. */
export const endedHere = (b: Backend, list: readonly Backend[], here: Access): number | undefined => endedAt({ ...(b.machineId ? { machineId: b.machineId } : {}), hosts: hostsOf(b), shared: sharesId(b, list) }, here)
/** The list once this computer's server has these: one whose access was ended runs nothing here either, until the owner pairs the two by hand again. Null when nothing changes. */
export function afterRevoked(list: readonly Entry[], here: Access): Entry[] | null {
  let changed = false
  const next = list.map((b): Entry => {
    if (b.kind !== 'remote') return b
    const at = endedHere(b, list, here), out = at !== undefined, yes = b.letIn ?? (at ? b.pairedAt : 0) // an older server does not say when
    if (out ? b.noServe || (yes > 0 && at <= yes) : !b.letIn) return b
    changed = true
    const { letIn: _was, ...rest } = b
    return out ? { ...rest, noServe: true, ended: true } : rest
  })
  return changed ? next : null
}
/** The computers not to be paired with again by themselves, after the list changed: those taken off it now join them, and one that is (back) in it is not among them. */
export function removedAfter(was: unknown, before: readonly Backend[], now: readonly Backend[]): string[][] {
  const kept = (Array.isArray(was) ? (was as unknown[]) : []).filter((g): g is string[] => Array.isArray(g) && g.every((x) => typeof x === 'string'))
  const gone = before.filter((b) => b.kind === 'remote' && !now.some((x) => x.id === b.id)).map((b) => namesOf(sharesId(b, now) ? { ...b, machineId: undefined } : b)), here = new Set(now.filter((b) => b.kind === 'remote').flatMap(namesOf))
  return [...new Map([...kept, ...gone].filter((g) => g.length && !g.some((x) => here.has(x))).map((g) => [g.join('\n'), g])).values()].slice(-100)
}
/** The computers this one's server lets in only with a code: taken off the list, or refused commands here. `unsure`: a refused server never said which computer it is. */
export interface KeepOut { removed: string[][]; refused: string[][]; unsure: boolean }
/** What this computer's server is to go by. `there`: what it has from before. What this list no longer says is kept from it (a damaged settings file starts over empty), until that computer is paired by hand. */
export function keepOut(list: readonly Backend[], removed: readonly string[][], there: KeepOut): KeepOut {
  const refused = list.filter((b) => b.kind === 'remote' && b.noServe)
  return { removed: removedAfter([...removed, ...there.removed, ...there.refused], [], list), refused: refused.map(namesOf), unsure: refused.some((b) => !b.machineId) }
}

/** Pairing adds a backend. One that is there already is updated: the same pairing (token), which learns this address and keeps its own first, else the entry it is known to be (`id`), else the same URL, else the same computer at a new one. */
export function upsertRemote(list: readonly Entry[], p: { url: string; token: string; name: string; id?: string; grant?: PairGrant; secrets?: boolean; /** The owner's answer whether its server may run things here; absent: they were not asked, so an earlier one stays. */ noServe?: boolean; oneWay?: boolean; machineId?: string; /** It is another computer than the one listed with this machine id. */ apart?: boolean }, now = Date.now(), newId: () => string = () => randomUUID().slice(0, 8)): { backends: Entry[]; id: string } {
  const remotes = list.filter((b) => b.kind === 'remote')
  const hit = remotes.find((b) => b.token === p.token) ?? remotes.find((b) => b.id === p.id) ?? remotes.find((b) => keyOf(b.url) === keyOf(p.url)) ?? (p.apart ? undefined : remotes.find((b) => !!p.machineId && b.machineId === p.machineId))
  const url = hit?.token === p.token ? hit.url : p.url, letIn = p.noServe ?? hit?.noServe ? undefined : p.noServe === undefined ? hit?.letIn ?? 0 : now // the url the token was given at
  const routes = (prev?: Backend): string[] => {
    const had = prev ? [prev.url, ...(prev.routes ?? [])].filter((u) => keyOf(u) !== keyOf(url)) : []
    return [url, ...had].some((u) => keyOf(u) === keyOf(p.url)) ? had.slice(0, MAX_ROUTES) : [...had.slice(0, MAX_ROUTES - 1), p.url]
  }
  const entry = (id: string, prev?: Entry): Entry => ({ id, name: prev?.name ?? p.name, url, token: p.token, kind: 'remote', pairedAt: now, lastUsedAt: prev?.lastUsedAt ?? now, ...(p.grant && { grant: p.grant }), ...(p.secrets && { secrets: true }), ...((p.noServe ?? prev?.noServe) && { noServe: true }), ...(routes(prev).length && { routes: routes(prev) }), ...(prev?.was && { was: prev.was }), ...(prev?.pinned && { pinned: true }), ...((p.machineId ?? prev?.machineId) && { machineId: p.machineId ?? prev?.machineId }), ...(letIn !== undefined && { letIn }), ...(p.noServe === undefined && prev?.ended && { ended: true }), ...((p.oneWay ?? prev?.oneWay) && { oneWay: true }) })
  const others = (all: readonly Entry[]): Entry[] => all.map((b) => { // another computer was at this address before: it is no way to that one any more
    if (b === hit || !p.machineId || !b.machineId || b.machineId === p.machineId || !b.routes?.some((u) => keyOf(u) === keyOf(p.url))) return b
    const { routes, ...rest } = b, left = routes.filter((u) => keyOf(u) !== keyOf(p.url))
    return { ...rest, ...(left.length && { routes: left }), was: [p.url, ...(b.was ?? [])].slice(0, MAX_ROUTES) }
  })
  if (hit) return { backends: others(list).map((b) => (b === hit ? entry(hit.id, hit) : b)), id: hit.id }
  const id = newId()
  return { backends: [...others(list), entry(id)], id }
}

export function renameBackend(list: readonly Backend[], id: string, name: string): Backend[] | null {
  const n = name.trim().slice(0, 60)
  if (!n || !list.some((b) => b.id === id)) return null
  return list.map((b) => (b.id === id ? { ...b, name: n } : b))
}

/** Local cannot be removed. Removing the active backend makes local active. `null`: nothing to remove. */
export function removeBackend(list: readonly Backend[], activeId: string, id: string): { backends: Backend[]; activeId: string } | null {
  const b = list.find((x) => x.id === id)
  if (!b || b.kind === 'local') return null
  return { backends: list.filter((x) => x.id !== id), activeId: activeId === id ? LOCAL_ID : activeId }
}

/** The renderer's view: id, name, url, kind and flags. Never the token or secrets. */
export function toViews(list: readonly Backend[], activeId: string, runningId: string): BackendView[] {
  const views = list.map((b): BackendView => ({ id: b.id, name: b.name, url: b.url, kind: b.kind, pairedAt: b.pairedAt, lastUsedAt: b.lastUsedAt, ...(b.grant && { grant: b.grant }), active: b.id === activeId, running: b.id === runningId, removable: b.kind !== 'local', routes: b.routes ?? [], pinned: b.pinned === true, mcpUrl: `${b.url.replace(/\/+$/, '')}/mcp` }))
  return views.sort((a, b) => Number(b.pinned) - Number(a.pinned)) // stable: pinned first, the rest keep their order
}

export const MAX_ROUTES = 5
/** A list of addresses for one server: https, or http to this computer or a Tailscale address,  no credentials, no repeats of the primary or each other, at most MAX_ROUTES. `error` names the first bad entry. */
export function cleanRoutes(primary: string, input: readonly unknown[]): { routes: string[]; error?: string } {
  const seen = new Set([keyOf(primary)])
  const routes: string[] = []
  for (const raw of input) {
    const t = typeof raw === 'string' ? raw.trim() : ''
    if (!t) continue
    let u: URL
    try { u = new URL(t) } catch { return { routes, error: `"${t}" is not a web address.` } }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return { routes, error: `"${t}" must be an http or https address without a sign-in in it.` }
    if (!isPairableUrl(t)) return { routes, error: `"${t}" must use https (plain http works only for this computer or a Tailscale address).` } // the sign-in token goes to whatever answers there
    const k = keyOf(t)
    if (seen.has(k)) continue
    seen.add(k)
    routes.push(u.origin + u.pathname.replace(/\/+$/, ''))
  }
  return routes.length > MAX_ROUTES + 1 ? { routes, error: `At most ${MAX_ROUTES + 1} addresses.` } : { routes }
}

/** Remote only (local has one address). `addresses` is the whole ordered list: the first becomes the server's `url` (the preferred one), the rest its routes; one left out is remembered in `was`. `null`: unknown id, local, empty, or a bad address. */
export function setRoutes(list: readonly Backend[], id: string, addresses: readonly unknown[]): Backend[] | null {
  const b = list.find((x) => x.id === id)
  if (!b || b.kind !== 'remote') return null
  const { routes: all, error } = cleanRoutes('', addresses)
  if (error || !all.length) return null
  const [url, ...routes] = all
  const now = new Set(all.map(keyOf)), was = [...new Set([b.url, ...(b.routes ?? []), ...(b.was ?? [])].filter((u) => !now.has(keyOf(u))))].slice(0, MAX_ROUTES)
  return list.map((x) => { if (x.id !== id) return x; const { routes: _old, was: _was, ...rest } = x; return { ...rest, url: url!, ...(routes.length && { routes }), ...(was.length && { was }) } })
}

export function setPinned(list: readonly Backend[], id: string, pinned: boolean): Backend[] | null {
  if (!list.some((x) => x.id === id)) return null
  return list.map((x) => { if (x.id !== id) return x; const { pinned: _old, ...rest } = x; return pinned ? { ...rest, pinned: true } : rest })
}

/** The remote the active backend points at; null when it is local (the old `remoteServer` shape server.ts reads). */
export const activeRemote = (list: readonly Backend[], activeId: string): { url: string; token: string } | null => {
  const b = list.find((x) => x.id === activeId)
  return b && b.kind === 'remote' ? { url: b.url, token: b.token } : null
}

/** When home does not answer: the other remote backends to offer, online ones first (then most recently used). Local is its own button ("Use local"). */
export function fallbackChoices(list: readonly Backend[], activeId: string, online: Readonly<Record<string, boolean>>): Backend[] {
  return list.filter((b) => b.kind === 'remote' && b.id !== activeId)
    .sort((a, b) => Number(!!online[b.id]) - Number(!!online[a.id]) || b.lastUsedAt - a.lastUsedAt)
}

/** A server that says what it is called in /health. TODO(instances): the server does not expose its instance name yet (feat/instances-code-mode); this reads `name` or `instanceName` once it does, until then the pairing falls back to the URL host. */
export function instanceNameOf(health: unknown): string | undefined {
  const h = health as { instanceName?: unknown; name?: unknown } | null
  const n = typeof h?.instanceName === 'string' ? h.instanceName : typeof h?.name === 'string' ? h.name : ''
  return n.trim().slice(0, 60) || undefined
}
export const nameForUrl = (url: string, health?: unknown): string => instanceNameOf(health) ?? hostOf(url)
