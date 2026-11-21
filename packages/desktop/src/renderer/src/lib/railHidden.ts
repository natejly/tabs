import { useSyncExternalStore } from 'react'

/** The sidebar hidden entirely (⌘\\), per window, remembered across restarts. ⌘B toggles icons <-> hidden (nextRailStep). */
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

function pulseRailAnim(): void { const el = document.documentElement; el.setAttribute('data-rail-anim', ''); setTimeout(() => el.removeAttribute('data-rail-anim'), 160) }
/** `animate`: pointer-triggered (button, menu, palette) collapses over 120ms; the keyboard path is instant (CSS skips it under reduced motion). */
export function setRailHidden(v: boolean, animate = false): void {
  if (v === railHidden()) return
  hidden = v
  saveRailHidden(v)
  const el = document.documentElement
  if (animate) pulseRailAnim()
  el.toggleAttribute('data-rail-hidden', v)
  subs.forEach((f) => f())
}
/** ⌘B: the step after `hidden`. */
export const nextRailStep = (hidden: boolean): 'icons' | 'hidden' => hidden ? 'icons' : 'hidden'
/** Stage full view (set on <html> by Shell, chat view only): the sidebar is hidden without touching the saved state. The toggle then peeks it back until full view ends. */
const fullOn = (): boolean => document.documentElement.hasAttribute('data-stage-full')
export function setStageFull(on: boolean): void {
  const el = document.documentElement
  if (on === fullOn()) return
  pulseRailAnim()
  el.toggleAttribute('data-stage-full', on)
  el.removeAttribute('data-rail-peek')
  subs.forEach((f) => f())
}
export function toggleRail(animate = false): void {
  if (!fullOn()) return setRailHidden(!railHidden(), animate)
  pulseRailAnim()
  document.documentElement.toggleAttribute('data-rail-peek')
  subs.forEach((f) => f())
}
/** What is on screen: hidden by choice, or by full view unless peeked. */
export const railShown = (): boolean => { const el = document.documentElement; return el.hasAttribute('data-stage-full') ? el.hasAttribute('data-rail-peek') : !railHidden() }

/** Apply the saved state to <html> before first paint (CSS keys off data-rail-hidden / data-mac). */
export function initRail(): void {
  const el = document.documentElement
  el.toggleAttribute('data-rail-hidden', railHidden())
  el.toggleAttribute('data-mac', /Mac/.test(navigator.platform))
  const fs = () => el.toggleAttribute('data-fs', innerWidth === screen.width && innerHeight === screen.height) // OS full screen hides the traffic lights
  fs(); addEventListener('resize', fs)
}
export const useRailHidden = (): boolean => useSyncExternalStore((cb) => (subs.add(cb), () => { subs.delete(cb) }), () => !railShown())
