import { useSyncExternalStore } from 'react'

/** What a page tab shows in the one-row toolbar (the top rail): its address, loading state and actions. The page (WebTab) publishes it while mounted; the rail reads the front tab's. */
export interface WebBar {
  url: string
  title: string
  loading: boolean
  /** Saved Chrome logins that match this page, and sign-in shares for this site, for the ⋯ menu. */
  saved: { id: string; label: string; host: string }[]
  shared: { id: string; label: string }[]
  act: {
    back(): void; forward(): void; reload(): void; stop(): void; find(): void
    copyLink(): void; openInChrome(): void; inspect(): void; importLogins(): void
    fill(id: string): void; stopSharing(id: string): void
    /** The toolbar Bot chip's two actions; in Full the rail's Bot chip carries them in its menu. */
    ask(): void; hand(): void
  }
}
const bars = new Map<string, WebBar>()
const subs = new Set<() => void>()
export function setWebBar(tabId: string, bar: WebBar | null): void {
  if (bar) bars.set(tabId, bar); else bars.delete(tabId)
  subs.forEach((f) => f())
}
export const useWebBar = (tabId: string | null | undefined): WebBar | undefined =>
  useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => (tabId ? bars.get(tabId) : undefined))
