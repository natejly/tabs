import type { OwnerSite } from '@boathouse/protocol'
import { sameKey } from '../../../shared/bookmarks'
import { webTarget } from '../../../shared/webUrl'

/** The New tab's shortcuts (Chrome's): the owner's own first, then the most visited sites, one row of them. Kept per computer, like the rest of the page's choices. */
export interface Shortcut { title: string; url: string }
export interface NtpPrefs { mine: Shortcut[]; /** Most visited sites the owner removed (sameKey). */ hidden: string[]; /** Parts of the page that are switched off. */ off: NtpPart[] }
export type NtpPart = 'sites' | 'coding' | 'running' | 'library' | 'servers'
export const NTP_PARTS: readonly NtpPart[] = ['sites', 'coding', 'running', 'library', 'servers']
export const NTP_SHOW = 5 // one row
export const NTP_MAX = 10 // kept in storage: shortcuts saved when the page had two rows come back as the first ones are removed
export const EMPTY_NTP: NtpPrefs = { mine: [], hidden: [], off: [] }

const web = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)
/** Read back from storage, forced to its shape: a bad row costs itself only. */
export function cleanNtp(raw: unknown): NtpPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  return {
    mine: list(r.mine).flatMap((x) => { const s = x as Partial<Shortcut> | null; return s && web(s.url) ? [{ title: typeof s.title === 'string' && s.title.trim() ? s.title.slice(0, 80) : s.url, url: s.url }] : [] }).slice(0, NTP_MAX),
    hidden: list(r.hidden).filter((x): x is string => typeof x === 'string').slice(-200),
    off: NTP_PARTS.filter((p) => list(r.off).includes(p)),
  }
}

export function shortcutSites(p: NtpPrefs, top: OwnerSite[]): (OwnerSite & { mine?: true })[] {
  const mine = p.mine.map((s) => ({ kind: 'bookmark' as const, title: s.title, url: s.url, at: 0, mine: true as const }))
  const seen = new Set([...mine.map((s) => sameKey(s.url)), ...p.hidden])
  const visited = p.off.includes('sites') ? [] : top.filter((s) => !seen.has(sameKey(s.url)))
  return [...mine, ...visited].slice(0, NTP_SHOW)
}

/** What the Add / Edit dialog saves: an address as typed ("github.com") becomes a page address; null when it is not one. */
export function shortcutOf(title: string, address: string): Shortcut | null {
  const t = webTarget(address.trim())
  return t && !t.search && web(t.url) ? { title: title.trim().slice(0, 80) || t.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''), url: t.url } : null
}
/** Saves `next`; `was` is the tile it replaces. Editing a most visited site makes it the owner's own and takes the visited one off the page. */
export function putShortcut(p: NtpPrefs, next: Shortcut, was?: { url: string; mine?: boolean }): NtpPrefs {
  const k = sameKey(next.url), old = was && sameKey(was.url)
  const at = was?.mine ? p.mine.findIndex((s) => sameKey(s.url) === old) : -1
  const rest = p.mine.filter((s, i) => i !== at && sameKey(s.url) !== k)
  const mine = [...rest]
  mine.splice(at < 0 ? mine.length : at, 0, next)
  return { ...p, mine: mine.slice(-NTP_MAX), hidden: was && !was.mine && old !== k ? [...p.hidden, old!] : p.hidden.filter((h) => h !== k) }
}
/** The page already has the owner's own shortcut to this address (`was` is the one being edited). */
export const hasShortcut = (p: NtpPrefs, url: string, was?: { url: string }): boolean => { const k = sameKey(url); return k !== (was && sameKey(was.url)) && p.mine.some((s) => sameKey(s.url) === k) }
/** Undo of one removal: that tile comes back where it was; whatever changed since stays. */
export function undropShortcut(p: NtpPrefs, was: NtpPrefs, url: string): NtpPrefs {
  const k = sameKey(url), at = was.mine.findIndex((s) => sameKey(s.url) === k)
  const mine = at < 0 || p.mine.length >= NTP_MAX || p.mine.some((s) => sameKey(s.url) === k) ? p.mine : [...p.mine.slice(0, at), was.mine[at]!, ...p.mine.slice(at)]
  return { ...p, mine, hidden: was.hidden.includes(k) ? p.hidden : p.hidden.filter((h) => h !== k) }
}
export function dropShortcut(p: NtpPrefs, s: { url: string; mine?: boolean }): NtpPrefs {
  const k = sameKey(s.url)
  return { ...p, mine: p.mine.filter((x) => sameKey(x.url) !== k), hidden: [...p.hidden.filter((h) => h !== k), k] }
}
export const togglePart = (p: NtpPrefs, part: NtpPart): NtpPrefs => ({ ...p, off: p.off.includes(part) ? p.off.filter((x) => x !== part) : [...p.off, part] })

const KEY = 'boathouse.ntp'
export const readNtp = (): NtpPrefs => { try { return cleanNtp(JSON.parse(localStorage.getItem(KEY) ?? 'null')) } catch { return EMPTY_NTP } }
export const writeNtp = (p: NtpPrefs): void => { try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* quota: the change lasts until the tab closes */ } }
/** Other New tabs and windows follow a change (the storage event never fires in the window that wrote it). */
export function onNtp(f: () => void): () => void {
  const h = (e: StorageEvent) => { if (e.key === KEY) f() }
  window.addEventListener('storage', h)
  return () => window.removeEventListener('storage', h)
}

/** Arrow keys over a grid of tiles: the nearest box in that direction, or the same index at the edge. Boxes are in reading order. */
export function gridStep(boxes: { x: number; y: number; w: number; h: number }[], i: number, dir: 'left' | 'right' | 'up' | 'down'): number {
  if (!boxes.length) return -1
  if (i < 0) return dir === 'up' ? boxes.length - 1 : 0
  if (dir === 'left' || dir === 'right') return Math.min(boxes.length - 1, Math.max(0, i + (dir === 'left' ? -1 : 1)))
  const a = boxes[i]!, cx = a.x + a.w / 2, sign = dir === 'down' ? 1 : -1
  let best = i, score = Infinity
  boxes.forEach((b, j) => {
    const dy = sign * (b.y - a.y)
    if (j === i || dy < a.h / 2) return // same line
    const s = dy * 4 + Math.abs(b.x + b.w / 2 - cx) // the next line first, then the closest column
    if (s < score) { score = s; best = j }
  })
  return best
}
