import { useEffect, useSyncExternalStore } from 'react'
import type { Bookmark } from '@boathouse/protocol'
import { api } from '../api'
import { nextPos } from '../../../shared/bookmarks'

/**
 * The owner's own bookmarks (plugin bookmarks). One copy for the star, the bar, the manager, the omnibox and the menu bar: components read it with useBookmarks,
 * every change goes through here, and the server's answer replaces the local row. Chrome's bookmarks are copied in once (importChrome), the first time the store is read and is empty.
 */
interface State { items: Bookmark[]; loaded: boolean }
let state: State = { items: [], loaded: false }
const subs = new Set<() => void>()
const set = (items: Bookmark[], loaded = true): void => { state = { items, loaded }; for (const f of subs) f() }
let loading: Promise<void> | null = null

export function loadBookmarks(force = false): Promise<void> {
  if (loading && !force) return loading
  loading = api.bookmarks().then(async (r) => {
    set(r.items)
    if (!r.imported) await copyImported().catch(() => {})
  }).catch(() => { loading = null }) // owner-only: a phone or a Bot window just has none
  return loading
}
/** The imported browser's bookmarks (read by desktop main) into our own: once on first load, and again after each import. Ones already here are skipped. */
export async function copyImported(): Promise<void> {
  const rows = (await window.desktop?.chromeOwner?.bookmarkRows?.().catch(() => [])) ?? []
  if (!rows.length) return // nothing imported yet: ask again after the owner imports (the next load)
  await api.bookmarkImport(rows.map((r) => ({ title: r.title, url: r.url, path: r.path ?? (r.bar ? 'bar' : 'other') })))
  const r = await api.bookmarks(); set(r.items)
}

/** "Remove imported data": the copied bookmarks go too; the ones the owner made stay. */
export async function removeImported(): Promise<void> { await api.bookmarkRemoveImported(); await loadBookmarks(true) }

export function useBookmarks(): State {
  useEffect(() => { void loadBookmarks() }, [])
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => state)
}
export const bookmarksNow = (): Bookmark[] => state.items

const put = (b: Bookmark): Bookmark => { set([...state.items.filter((x) => x.id !== b.id), b]); return b }
export const addBookmark = (b: { title?: string; url?: string; kind?: 'url' | 'folder'; parent?: string; pos?: number }): Promise<Bookmark> => api.bookmarkAdd(b).then(put)
export const editBookmark = (id: string, b: { title?: string; url?: string; parent?: string; pos?: number }): Promise<Bookmark> => api.bookmarkEdit(id, b).then(put)
export function removeBookmark(id: string): Promise<void> {
  const drop = new Set([id])
  for (let grew = true; grew;) { grew = false; for (const b of state.items) if (!drop.has(b.id) && drop.has(b.parent)) { drop.add(b.id); grew = true } }
  return api.bookmarkDelete(id).then(() => set(state.items.filter((b) => !drop.has(b.id))))
}
/** Put `id` in `parent` just before `before` (or last). One write: the new position sits between its neighbours. */
export function moveBookmark(id: string, parent: string, before?: string): Promise<Bookmark> {
  const sibs = state.items.filter((b) => b.parent === parent && b.id !== id).sort((a, b) => a.pos - b.pos)
  const at = before ? sibs.findIndex((b) => b.id === before) : -1
  const pos = at < 0 ? nextPos(sibs) : at === 0 ? sibs[0]!.pos - 1 : (sibs[at - 1]!.pos + sibs[at]!.pos) / 2
  return editBookmark(id, { parent, pos })
}
/** Bookmark every page in `pages` in a new folder on the bar (Chrome's Bookmark All Tabs). */
export async function bookmarkAll(pages: { title: string; url: string }[], name: string): Promise<void> {
  if (!pages.length) return
  const f = await addBookmark({ kind: 'folder', title: name, parent: 'bar' })
  for (const p of pages) await addBookmark({ title: p.title, url: p.url, parent: f.id })
}
