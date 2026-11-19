import { useSyncExternalStore } from 'react'
import type { HandOffPage } from './handOff'

/**
 * The page the owner has open right now (on the Stage), for the new-tab page and hand-offs. Whatever shows a page calls `setCurrentPage` while it is showing and
 * `setCurrentPage(null, key)` when it goes; today the Browser tab does, and the Stage mounts the same call. `key` stops a closing tab clearing another's page.
 */
export interface CurrentPage extends HandOffPage { key: string }
let cur: CurrentPage | null = null
const subs = new Set<() => void>()
export function setCurrentPage(p: HandOffPage | null, key = ''): void {
  if (p === null) { if (!cur || (key && cur.key !== key)) return; cur = null } else cur = { ...p, key }
  subs.forEach((f) => f())
}
export const currentPage = (): CurrentPage | null => cur
export const useCurrentPage = (): CurrentPage | null => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => cur)
