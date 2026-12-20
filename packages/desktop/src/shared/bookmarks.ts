// The owner's bookmarks, pure: lookups, the folder list, the omnibox match, how many bar buttons fit, and the menu-bar tree. Read by the renderer and by main (the Bookmarks menu).
import type { Bookmark, OwnerSite } from '@boathouse/protocol'

/** An address without its scheme, "www.", fragment or trailing slash, lower case: the star is filled for any spelling of the page. */
export const sameKey = (u: string): string => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/#.*$/, '').replace(/\/$/, '').toLowerCase()
export const byPos = (a: Bookmark, b: Bookmark): number => a.pos - b.pos || a.at - b.at
export const kids = (items: Bookmark[], parent: string): Bookmark[] => items.filter((b) => b.parent === parent).sort(byPos)
/** The bookmark of this page, if the owner starred it. */
export const bookmarkOf = (items: Bookmark[], url: string): Bookmark | undefined => { const k = sameKey(url); return k ? items.find((b) => b.kind === 'url' && b.url && sameKey(b.url) === k) : undefined }

/** "Bookmarks bar", "Other bookmarks", then every folder with its path ("Bookmarks bar / Dev"), depth first: the Folder list of the star bubble and the manager. */
export function folderChoices(items: Bookmark[]): { value: string; label: string }[] {
  const out = [{ value: 'bar', label: 'Bookmarks bar' }, { value: 'other', label: 'Other bookmarks' }]
  const walk = (parent: string, label: string, depth: number): void => {
    if (depth > 8) return
    for (const f of kids(items, parent)) if (f.kind === 'folder') { const l = `${label} / ${f.title}`; out.push({ value: f.id, label: l }); walk(f.id, l, depth + 1) }
  }
  walk('bar', 'Bookmarks bar', 0); walk('other', 'Other bookmarks', 0)
  return out
}
/** The folders a folder may move into: not itself, not below itself. */
export function folderChoicesFor(items: Bookmark[], id: string): { value: string; label: string }[] {
  const bad = new Set([id])
  for (let grew = true; grew;) { grew = false; for (const b of items) if (!bad.has(b.id) && bad.has(b.parent)) { bad.add(b.id); grew = true } }
  return folderChoices(items).filter((c) => !bad.has(c.value))
}

/** Own bookmarks that match the typed text (title or address words, all of them), as omnibox rows. */
export function matchOwn(items: Bookmark[], text: string, limit = 3): OwnerSite[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return items.filter((b) => b.kind === 'url' && b.url && words.every((w) => b.title.toLowerCase().includes(w) || b.url!.toLowerCase().includes(w))).slice(0, limit).map((b) => ({ kind: 'bookmark' as const, title: b.title, url: b.url!, at: b.at }))
}

/** Chrome's bar metrics (chrome-visual-091..095). */
export const BAR = { height: 34, button: 28, maxButton: 150, gap: 4, lead: 6, trail: 8, chevron: 28, separator: 18 } as const
/**
 * How many buttons (widths in px, in order) fit in `avail`: they are `gap` apart after `lead`, and when any are left out the chevron (`BAR.chevron` + gap) takes the end.
 * Returns the count shown; the rest go to the overflow menu.
 */
export function fitBar(widths: number[], avail: number): number {
  const room = (reserve: number): number => { let used = BAR.lead, n = 0; for (const w of widths) { if (used + w + reserve > avail - BAR.trail) break; used += w + BAR.gap; n++ } return n }
  const all = room(0)
  return all === widths.length ? all : room(BAR.chevron + BAR.gap)
}

export interface MenuNode { label: string; url?: string; children?: MenuNode[] }
/** The Bookmarks menu of the menu bar: bar items (folders as submenus) then "Other Bookmarks". Bounded so a huge tree stays a usable menu. */
export function menuTree(items: Bookmark[], cap = 60): { bar: MenuNode[]; other: MenuNode[] } {
  let left = 400
  const walk = (parent: string, depth: number): MenuNode[] => kids(items, parent).slice(0, cap).flatMap((b): MenuNode[] => {
    if (left-- <= 0) return []
    const label = b.title.slice(0, 60) || b.url || 'Untitled'
    return b.kind === 'folder' ? [{ label, children: depth < 6 ? walk(b.id, depth + 1) : [] }] : b.url ? [{ label, url: b.url }] : []
  })
  return { bar: walk('bar', 0), other: walk('other', 0) }
}
/** The next free position under a list of siblings. */
export const nextPos = (sibs: Bookmark[]): number => sibs.reduce((m, b) => Math.max(m, b.pos), -1) + 1
