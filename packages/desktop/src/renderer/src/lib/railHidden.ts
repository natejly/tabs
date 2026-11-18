import { useSyncExternalStore } from 'react'

/** The sidebar hidden entirely (⌘\\), per window, remembered across restarts. ⌘B cycles wide -> icons -> hidden -> wide (nextRailStep). */
export const RAIL_HIDDEN_KEY = 'boathouse.railHidden'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export function loadRailHidden(st?: Store): boolean {
  try { return (st ?? localStorage).getItem(RAIL_HIDDEN_KEY) === '1' } catch { return false }
}
export function saveRailHidden(v: boolean, st?: Store): void {
  try { const s = st ?? localStorage; if (v) s.setItem(RAIL_HIDDEN_KEY, '1'); else s.removeItem(RAIL_HIDDEN_KEY) } catch { /* private mode */ }
}

let hidden: boolean | null = null
const subs = new Set<() => void>()
export const railHidden = (): boolean => (hidden ??= loadRailHidden())

/** `animate`: pointer-triggered (button, menu, palette) collapses over 120ms; the keyboard path is instant (CSS skips it under reduced motion). */
export function setRailHidden(v: boolean, animate = false): void {
  if (v === railHidden()) return
  hidden = v
  saveRailHidden(v)
  const el = document.documentElement
  if (animate) { el.setAttribute('data-rail-anim', ''); setTimeout(() => el.removeAttribute('data-rail-anim'), 160) }
  el.toggleAttribute('data-rail-hidden', v)
  subs.forEach((f) => f())
}
/** ⌘B: the step after `state`; hidden is the third stop. */
export const nextRailStep = (hidden: boolean, wide: boolean): 'wide' | 'icons' | 'hidden' => hidden ? 'wide' : wide ? 'icons' : 'hidden'
export const toggleRail = (animate = false): void => setRailHidden(!railHidden(), animate)

/** Apply the saved state to <html> before first paint (CSS keys off data-rail-hidden / data-mac). */
export function initRail(): void {
  const el = document.documentElement
  el.toggleAttribute('data-rail-hidden', railHidden())
  el.toggleAttribute('data-mac', /Mac/.test(navigator.platform))
}
export const useRailHidden = (): boolean => useSyncExternalStore((cb) => (subs.add(cb), () => { subs.delete(cb) }), railHidden)
