/**
 * Tab strip motion (Chrome's behaviour, P49): tabs slide to their new place when one opens, closes or is reordered (FLIP),
 * and closing tabs with the mouse holds every width until the pointer leaves the strip, so the next x stays under the cursor.
 */
import { keyDriven, motionMs, motionToken, reduceMotion } from './motion'

/** How far each tab that was on show before moved (previous left minus next left); tabs that did not move, or are new, are left out. */
export function flipDeltas(prev: ReadonlyMap<string, number>, next: ReadonlyMap<string, number>): Map<string, number> {
  const out = new Map<string, number>()
  for (const [id, x] of next) { const p = prev.get(id); if (p !== undefined && Math.abs(p - x) >= 1) out.set(id, p - x) }
  return out
}

/** Each tab's left edge in its scroller's content space, so scrolling alone never reads as a move. */
export function tabLefts(root: HTMLElement): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of root.querySelectorAll<HTMLElement>('.bs-tab[data-tab-id]')) {
    const box = t.closest<HTMLElement>('.bs-scroll, .bs-bot-list')
    m.set(t.dataset.tabId!, t.getBoundingClientRect().left + (box?.scrollLeft ?? 0))
  }
  return m
}

/** Slide the tabs that moved from where they were. Reduced motion and keyboard-driven changes jump, as everywhere else. */
export function playFlip(root: HTMLElement, deltas: ReadonlyMap<string, number>): void {
  if (!deltas.size || reduceMotion() || keyDriven()) return
  const dur = motionMs('--dur-snap', 160), easing = motionToken('--ease-out', 'ease-out')
  for (const t of root.querySelectorAll<HTMLElement>('.bs-tab[data-tab-id]')) {
    const d = deltas.get(t.dataset.tabId!)
    if (d) t.animate([{ transform: `translateX(${d}px)` }, { transform: 'none' }], { duration: dur, easing })
  }
}

/** Closing mode: pin every tab at its width now. Call before the tab goes. */
export function holdWidths(root: HTMLElement): void {
  for (const t of root.querySelectorAll<HTMLElement>('.bs-tab')) {
    if (t.closest('.bs-group')) continue // a split group sizes itself
    const w = t.getBoundingClientRect().width
    t.style.flex = `0 0 ${w}px`; t.style.width = `${w}px`; t.dataset.held = ''
  }
}

export function releaseWidths(root: HTMLElement): void {
  for (const t of root.querySelectorAll<HTMLElement>('.bs-tab[data-held]')) { t.style.flex = ''; t.style.width = ''; delete t.dataset.held }
}
