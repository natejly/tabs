import { useSyncExternalStore } from 'react'

/**
 * Page icons for tabs, rows and chips. Main fetches them (the app's CSP blocks remote images) and sends data: URLs per site (main/favicon.ts);
 * this store holds what arrived and asks main's cache for a site it has not heard about. No icon: callers draw the globe (or the Bot).
 */
const icons = new Map<string, string>()
const asked = new Set<string>()
const subs = new Set<() => void>()
let wired = false
const emit = () => subs.forEach((f) => f())
export const originOf = (url?: string): string => { try { const u = new URL(url ?? ''); return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : '' } catch { return '' } }
export function setFavicon(origin: string, dataUrl: string): void { if (origin && icons.get(origin) !== dataUrl) { icons.set(origin, dataUrl); emit() } }
const wire = () => { if (!wired) { wired = true; window.desktop?.web?.onFavicon?.((e) => setFavicon(e.origin, e.dataUrl)) } }

/** The icon (a data: URL) for the site of `url`, or undefined. `probe`: a Bot's browser page, where main may also try /favicon.ico. */
export function useFavicon(url?: string, probe = false): string | undefined {
  wire()
  const origin = originOf(url)
  const src = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => (origin ? icons.get(origin) : undefined))
  if (origin && !src && !asked.has(origin + probe)) {
    asked.add(origin + probe)
    void window.desktop?.web?.favicon?.(origin, probe).then((d) => { if (d) setFavicon(origin, d) }).catch(() => {})
  }
  return src
}
