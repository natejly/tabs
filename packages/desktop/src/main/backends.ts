import { randomUUID } from 'node:crypto'
import type { Backend, BackendView, PairGrant } from '@boathouse/protocol'
import { isPairableUrl } from '@boathouse/protocol/joinlink'
// The list of servers this computer is paired to. Pure (no electron, no fs) so it can be unit-tested; local-settings.ts persists it.

export const LOCAL_ID = 'local'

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

function clean(b: unknown, now: number): Backend | null {
  const r = b as Partial<Backend> | null
  if (!r || typeof r.id !== 'string' || r.id === LOCAL_ID || typeof r.url !== 'string' || typeof r.token !== 'string' || !r.url || !r.token) return null
  const grant = grantOf(r.grant)
  return { id: r.id, name: typeof r.name === 'string' && r.name.trim() ? r.name : hostOf(r.url), url: r.url, token: r.token, kind: 'remote', pairedAt: num(r.pairedAt, now), lastUsedAt: num(r.lastUsedAt, now), ...(grant && { grant }), ...(r.secrets === true && { secrets: true }), ...(Array.isArray(r.routes) && r.routes.length && { routes: r.routes.filter((u): u is string => typeof u === 'string') }), ...(r.pinned === true && { pinned: true }), ...(typeof r.machineId === 'string' && r.machineId && { machineId: r.machineId }) }
}

/**
 * The list as stored: local always first (synthesised when missing, never deletable), junk dropped, ids unique.
 * No `backends` key yet: an old `remoteServer` becomes the first remote entry and the active one (it was in effect), else local is active.
 * `migrated` says the file should be rewritten.
 */
export function readBackends(raw: Raw, l: LocalInfo, now = Date.now(), newId: () => string = () => randomUUID().slice(0, 8)): { backends: Backend[]; activeId: string; migrated: boolean } {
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

/** Pairing adds a backend; the same URL updates its token (and grant) instead of duplicating. */
export function upsertRemote(list: readonly Backend[], p: { url: string; token: string; name: string; grant?: PairGrant; secrets?: boolean; noServe?: boolean; machineId?: string }, now = Date.now(), newId: () => string = () => randomUUID().slice(0, 8)): { backends: Backend[]; id: string } {
  const hit = list.find((b) => b.kind === 'remote' && keyOf(b.url) === keyOf(p.url))
  const entry = (id: string, prev?: Backend): Backend => ({ id, name: prev?.name ?? p.name, url: p.url, token: p.token, kind: 'remote', pairedAt: now, lastUsedAt: prev?.lastUsedAt ?? now, ...(p.grant && { grant: p.grant }), ...(p.secrets && { secrets: true }), ...((p.noServe ?? prev?.noServe) && { noServe: true }), ...(prev?.routes?.length && { routes: prev.routes }), ...(prev?.pinned && { pinned: true }), ...((p.machineId ?? prev?.machineId) && { machineId: p.machineId ?? prev?.machineId }) })
  if (hit) return { backends: list.map((b) => (b === hit ? entry(hit.id, hit) : b)), id: hit.id }
  const id = newId()
  return { backends: [...list, entry(id)], id }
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

/** Remote only (local has one address). `addresses` is the whole ordered list: the first becomes the server's `url` (the preferred one), the rest its routes. `null`: unknown id, local, empty, or a bad address. */
export function setRoutes(list: readonly Backend[], id: string, addresses: readonly unknown[]): Backend[] | null {
  const b = list.find((x) => x.id === id)
  if (!b || b.kind !== 'remote') return null
  const { routes: all, error } = cleanRoutes('', addresses)
  if (error || !all.length) return null
  const [url, ...routes] = all
  return list.map((x) => { if (x.id !== id) return x; const { routes: _old, ...rest } = x; return { ...rest, url: url!, ...(routes.length && { routes }) } })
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
