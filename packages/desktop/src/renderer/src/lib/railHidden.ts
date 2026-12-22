import { useSyncExternalStore } from 'react'

/** The sidebar hidden entirely (⌘\\), per window, remembered across restarts. */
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
  autoHidden = false // any manual choice wins over the sheet's own hide
  if (v === railHidden()) return
  hidden = v
  saveRailHidden(v)
  const el = document.documentElement
  if (animate) pulseRailAnim()
  el.toggleAttribute('data-rail-hidden', v)
  subs.forEach((f) => f())
}
let autoHidden = false
/** Only a narrow window's sheet closes on a pick. Native full screen keeps the rail: it is a column there, not a drawer. */
export const hideOnPick = (sheet: boolean, hidden: boolean): boolean => sheet && !hidden
export function railPicked(sheet = document.documentElement.hasAttribute('data-rail-sheet')): void {
  if (!hideOnPick(sheet, railHidden())) return
  setRailHidden(true, true)
  autoHidden = true // set after setRailHidden, which clears it
}
/** Brings back a rail that only the sheet hid, never one the owner hid. */
export function restoreAutoHidden(): void {
  if (autoHidden) setRailHidden(false)
}
export function toggleRail(animate = false): void { setRailHidden(!railHidden(), animate) }
export const railShown = (): boolean => !railHidden()

/** Apply the saved state to <html> before first paint (CSS keys off data-rail-hidden / data-mac). */
export function initRail(): void {
  const el = document.documentElement
  el.toggleAttribute('data-rail-hidden', railHidden())
  el.toggleAttribute('data-mac', /Mac/.test(navigator.platform))
  const fs = () => el.toggleAttribute('data-fs', innerWidth === screen.width && innerHeight === screen.height) // OS full screen hides the traffic lights
  fs(); addEventListener('resize', fs)
}
export const useRailHidden = (): boolean => useSyncExternalStore((cb) => (subs.add(cb), () => { subs.delete(cb) }), () => !railShown())

/** The window crossed the narrow breakpoint: the sidebar becomes a sheet that starts closed, and comes back when the window widens again. */
export function railSheet(narrow: boolean): void {
  document.documentElement.toggleAttribute('data-rail-sheet', narrow)
  if (narrow) { if (!railHidden()) { setRailHidden(true); autoHidden = true } } else restoreAutoHidden()
}
