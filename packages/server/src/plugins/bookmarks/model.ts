// The owner's own bookmarks (Chrome-style): folders, the Bookmarks bar and Other bookmarks. Pure rules; routes in index.ts store the rows.
import type { Bookmark } from '@boathouse/protocol'
export type { Bookmark }
export const ROOTS = ['bar', 'other'] as const
export const MAX_ROWS = 20_000
export const MAX_IMPORT = 5_000

/** Web addresses only (the same rule as the Browser tab): anything else is not a bookmark. The fragment stays: it is part of what the owner saved. */
export function cleanUrl(raw: unknown): string | null {
  try {
    const u = new URL(String(raw ?? '').trim())
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && u.href.length <= 2000 ? u.href : null
  } catch { return null }
}
export const cleanTitle = (raw: unknown, fallback = ''): string => String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || fallback

export const sorted = (rows: Bookmark[]): Bookmark[] => [...rows].sort((a, b) => a.pos - b.pos || a.at - b.at)
export const childrenOf = (rows: Bookmark[], parent: string): Bookmark[] => sorted(rows.filter((r) => r.parent === parent))
export const nextPos = (rows: Bookmark[], parent: string): number => rows.reduce((m, r) => (r.parent === parent ? Math.max(m, r.pos) : m), -1) + 1

/** Every folder id under `id` (and `id` itself). */
export function subtree(rows: Bookmark[], id: string): Set<string> {
  const out = new Set([id])
  for (let grew = true; grew;) { grew = false; for (const r of rows) if (!out.has(r.id) && out.has(r.parent)) { out.add(r.id); grew = true } }
  return out
}
/** May `id` move under `parent`? A root or an existing folder, and never into itself or something below it. */
export const canMove = (rows: Bookmark[], id: string, parent: string): boolean =>
  (ROOTS as readonly string[]).includes(parent) || (rows.some((r) => r.id === parent && r.kind === 'folder') && !subtree(rows, id).has(parent))

export interface ImportRow { title: string; url: string; /** Where Chrome had it: "bar/Dev/Tools" or "other/News"; absent = the bar's top level. */ path?: string }
/**
 * Chrome's bookmarks in as rows. Folders named in a path are created once and reused; an address already saved in the same place is skipped.
 * `fresh()` makes ids, `now` the added time. Returns only the new rows.
 */
export function planImport(rows: Bookmark[], items: ImportRow[], fresh: () => string, now: number): Bookmark[] {
  const all = [...rows], made: Bookmark[] = []
  const add = (b: Omit<Bookmark, 'pos' | 'at'>): Bookmark => { const r: Bookmark = { ...b, pos: nextPos(all, b.parent), at: now, imported: true }; all.push(r); made.push(r); return r }
  const folder = (parent: string, name: string): string => all.find((r) => r.kind === 'folder' && r.parent === parent && r.title === name)?.id ?? add({ id: fresh(), kind: 'folder', parent, title: name }).id
  for (const it of items.slice(0, MAX_IMPORT)) {
    const url = cleanUrl(it.url); if (!url) continue
    const [root = 'bar', ...names] = (it.path ?? 'bar').split('/').map((s) => s.trim()).filter(Boolean)
    let parent = (ROOTS as readonly string[]).includes(root) ? root : 'other'
    for (const n of names) parent = folder(parent, cleanTitle(n, 'Folder'))
    if (all.some((r) => r.kind === 'url' && r.parent === parent && r.url === url)) continue
    add({ id: fresh(), kind: 'url', parent, title: cleanTitle(it.title, url), url })
  }
  return made
}

/** The ids "Remove imported data" takes out: imported addresses, then imported folders left with nothing of the owner's in them. */
export function importedIds(rows: Bookmark[]): string[] {
  const gone = new Set(rows.filter((r) => r.imported && r.kind === 'url').map((r) => r.id))
  for (let grew = true; grew;) { grew = false; for (const f of rows) if (f.imported && f.kind === 'folder' && !gone.has(f.id) && rows.every((r) => r.parent !== f.id || gone.has(r.id))) { gone.add(f.id); grew = true } }
  return [...gone]
}
