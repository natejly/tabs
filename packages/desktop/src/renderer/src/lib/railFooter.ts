import { useSyncExternalStore } from 'react'

/** The sidebar's footer links. Settings is always there; the others can be hidden per computer (Settings > Appearance, or the link's menu). */
export const FOOTER_LINKS = [
  { id: 'prs', label: 'Pull requests' },
  { id: 'issues', label: 'Issues' },
  { id: 'usage', label: 'Usage' },
] as const
export type FooterLinkId = (typeof FOOTER_LINKS)[number]['id']
export const FOOTER_HIDDEN_KEY = 'boathouse.railFooterHidden'

type Store = Pick<Storage, 'getItem' | 'setItem'>
export function loadFooterHidden(st?: Store): FooterLinkId[] {
  try {
    const v: unknown = JSON.parse((st ?? localStorage).getItem(FOOTER_HIDDEN_KEY) ?? '[]')
    return Array.isArray(v) ? FOOTER_LINKS.map((l) => l.id).filter((id) => v.includes(id)) : []
  } catch { return [] }
}
let hidden: FooterLinkId[] | null = null
const subs = new Set<() => void>()
const read = (): FooterLinkId[] => (hidden ??= loadFooterHidden())
export function setFooterHidden(id: FooterLinkId, hide: boolean, st?: Store): void {
  const next = read().filter((x) => x !== id)
  if (hide) next.push(id)
  hidden = FOOTER_LINKS.map((l) => l.id).filter((x) => next.includes(x))
  try { (st ?? localStorage).setItem(FOOTER_HIDDEN_KEY, JSON.stringify(hidden)) } catch { /* private mode */ }
  subs.forEach((f) => f())
}
export const useFooterHidden = (): readonly FooterLinkId[] => useSyncExternalStore((cb) => (subs.add(cb), () => { subs.delete(cb) }), read)
