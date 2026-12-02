import { useSyncExternalStore } from 'react'

/** What the Settings search box has typed, shared with the Connections list so the page has one search field that also narrows its apps and skills. */
let text = ''
const subs = new Set<() => void>()
export const setAppsFilter = (q: string) => { if (q !== text) { text = q; subs.forEach((f) => f()) } }
export const useAppsFilter = (): string => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => text)
