import { randomUUID } from 'node:crypto'
import type { Backend, BackendView, PairGrant } from '@boathouse/protocol'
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
  return { id: r.id, name: typeof r.name === 'string' && r.name.trim() ? r.name : hostOf(r.url), url: r.url, token: r.token, kind: 'remote', pairedAt: num(r.pairedAt, now), lastUsedAt: num(r.lastUsedAt, now), ...(grant && { grant }), ...(r.secrets === true && { secrets: true }) }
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
export function upsertRemote(list: readonly Backend[], p: { url: string; token: string; name: string; grant?: PairGrant; secrets?: boolean; noServe?: boolean }, now = Date.now(), newId: () => string = () => randomUUID().slice(0, 8)): { backends: Backend[]; id: string } {
  const hit = list.find((b) => b.kind === 'remote' && keyOf(b.url) === keyOf(p.url))
  const entry = (id: string, prev?: Backend): Backend => ({ id, name: prev?.name ?? p.name, url: p.url, token: p.token, kind: 'remote', pairedAt: now, lastUsedAt: prev?.lastUsedAt ?? now, ...(p.grant && { grant: p.grant }), ...(p.secrets && { secrets: true }), ...((p.noServe ?? prev?.noServe) && { noServe: true }) })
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
  return list.map((b) => ({ id: b.id, name: b.name, url: b.url, kind: b.kind, pairedAt: b.pairedAt, lastUsedAt: b.lastUsedAt, ...(b.grant && { grant: b.grant }), active: b.id === activeId, running: b.id === runningId, removable: b.kind !== 'local' }))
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
