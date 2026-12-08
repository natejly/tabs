import { useSyncExternalStore } from 'react'
import { registrableDomain } from '@boathouse/protocol'

/**
 * Pinned sites: web pages that live in the sidebar under the Bots. A pin is the same Stage `web` item (id `web:<id>`, so the same webview and webContents: no reload)
 * with a record here that says it is pinned: its address, home address, title, icon and place in the list. The tab strip hides pinned items; the sidebar draws them.
 * Persisted in localStorage (the Stage restores the item itself; this record re-creates it when it is gone).
 */
export interface PinnedSite {
  /** The web tab's ref (the item's id is `web:<id>`). */
  id: string
  /** Where the page is now, and where it was when pinned. */
  url: string
  home: string
  title: string
  /** The owner's own label (Rename). */
  name?: string
  /** The best icon main could find, a data: URL. */
  icon?: string
  /** The origin `icon` was fetched for: a site change fetches again. */
  iconOf?: string
}
type Store = Pick<Storage, 'getItem' | 'setItem'>
const KEY = 'boathouse.pinnedSites'
export const PIN_MAX = 24

const str = (v: unknown, max = 4096): string => (typeof v === 'string' ? v.slice(0, max) : '')
export function sanitizePins(raw: unknown): PinnedSite[] {
  const seen = new Set<string>()
  const out: PinnedSite[] = []
  for (const v of Array.isArray(raw) ? raw : []) {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    const id = str(o.id, 80), url = str(o.url, 2048)
    if (!id || !url || seen.has(id)) continue
    seen.add(id)
    const icon = typeof o.icon === 'string' && o.icon.startsWith('data:image/') && o.icon.length < 120_000 ? o.icon : undefined
    out.push({ id, url, home: str(o.home, 2048) || url, title: str(o.title, 200), ...(str(o.name, 60) ? { name: str(o.name, 60) } : {}), ...(icon ? { icon, iconOf: str(o.iconOf, 300) } : {}) })
  }
  return out.slice(0, PIN_MAX)
}
export const readPins = (st?: Store): PinnedSite[] => { try { return sanitizePins(JSON.parse((st ?? localStorage).getItem(KEY) ?? 'null')) } catch { return [] } }
const writePins = (l: PinnedSite[], st?: Store): void => { try { (st ?? localStorage).setItem(KEY, JSON.stringify(l)) } catch { /* private mode */ } }

let cache: PinnedSite[] | undefined
let ver = 0
const subs = new Set<() => void>()
const now = (): PinnedSite[] => (cache ??= typeof localStorage === 'undefined' ? [] : readPins())
const commit = (l: PinnedSite[]): void => { cache = l; ver++; writePins(l); subs.forEach((f) => f()) }

export const pinnedSites = (): PinnedSite[] => now()
export const isPinned = (id: string): boolean => now().some((p) => p.id === id)
export const usePinnedSites = (): PinnedSite[] => { useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => ver); return now() }
/** The Stage item id of a pin. */
export const pinItemId = (id: string): string => `web:${id}`
/** The pin of a Stage item id, if it is one. */
export const pinOfItem = (itemId: string): PinnedSite | undefined => now().find((p) => pinItemId(p.id) === itemId)

export function addPin(p: Pick<PinnedSite, 'id' | 'url' | 'title'> & Partial<PinnedSite>): boolean {
  if (!p.url || isPinned(p.id) || now().length >= PIN_MAX) return false
  commit([...now(), ...sanitizePins([{ home: p.url, ...p }])])
  return true
}
export const removePin = (id: string): void => { if (isPinned(id)) commit(now().filter((p) => p.id !== id)) }
export function patchPin(id: string, patch: Partial<Omit<PinnedSite, 'id' | 'home'>>): void {
  const cur = now().find((p) => p.id === id)
  if (!cur) return
  const next = { ...cur, ...patch }
  if ((Object.keys(patch) as (keyof typeof patch)[]).every((k) => cur[k] === next[k])) return
  commit(now().map((p) => (p.id === id ? next : p)))
}
export const renamePin = (id: string, name: string): void => patchPin(id, { name: name.trim().slice(0, 60) || undefined })
/** `id` moves to sit before `before`, or last when `before` is null. */
export function movePin(id: string, before: string | null): void {
  const l = now()
  const p = l.find((x) => x.id === id)
  if (!p || id === before) return
  const rest = l.filter((x) => x.id !== id)
  const at = before === null ? rest.length : rest.findIndex((x) => x.id === before)
  const next = [...rest.slice(0, at < 0 ? rest.length : at), p, ...rest.slice(at < 0 ? rest.length : at)]
  if (next.every((x, i) => x === l[i])) return
  commit(next)
}
/** Test hook. */
export const resetPins = (): void => { cache = []; ver++; subs.forEach((f) => f()) }

/** The label: the owner's name, else the page title, else the host. */
export const pinLabel = (p: Pick<PinnedSite, 'name' | 'title' | 'url'>): string => p.name || p.title || hostOf(p.url)
export const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }

/** An unread count in the page title: Gmail "Inbox (3) - me@x.com", "(5) Home / X". Only 1-3 digits in the first part of the title (a year is not a count). */
export function titleCount(title: string): number {
  const m = /^\s*\((\d{1,3})\)|^[^|\-–—·]*?\((\d{1,3})\)/.exec(title)
  const n = m ? Number(m[1] ?? m[2]) : 0
  return n > 0 ? n : 0
}

/** A stable hue for a site (the letter tile's colour). */
export function siteHue(url: string): number {
  const h = hostOf(url)
  let x = 0
  for (const c of registrableDomain(h) || h) x = (x * 31 + c.charCodeAt(0)) % 360
  return x
}
export const siteLetter = (p: Pick<PinnedSite, 'name' | 'title' | 'url'>): string => {
  const host = hostOf(p.url).replace(/^(www|mail|app|web|m)\./, '')
  return ([...(p.name || host)][0] ?? '?').toUpperCase()
}

export { leavesSite } from '../../../shared/pinnedNav'
