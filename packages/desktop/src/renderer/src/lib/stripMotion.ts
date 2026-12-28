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

/** How far a tab is drawn from where it is laid out: a slide in flight (playFlip) or a drag's displacement (previewShift). */
const slideOf = (t: HTMLElement): number => { const tf = getComputedStyle(t).transform; return !tf || tf === 'none' ? 0 : new DOMMatrixReadOnly(tf).m41 }

/** Your tabs and a Bot's are two lists, each measured from its own edge. A tab handed from one to the other counts as new there: the two places cannot be compared, and a slide between them would sweep over the whole strip. */
const keyOf = (t: HTMLElement): string => (t.closest('.bs-bot-list') ? 'bot:' : '') + t.dataset.tabId!

/**
 * Each tab's left edge inside its scroller's content, so scrolling the strip or moving all of it (the window, the sidebar, the divider) never reads as a tab that moved.
 * It is where the tab is laid out, not where a slide draws it: a render during a slide would take the sliding tabs for moved ones and send them off again, farther each time.
 * `drawn`: where the tab shows instead (a drop slides the tabs from their displaced places).
 */
export function tabLefts(root: HTMLElement, drawn = false): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of root.querySelectorAll<HTMLElement>('.bs-tab[data-tab-id]')) {
    const box = t.closest<HTMLElement>('.bs-scroll, .bs-bot-list')
    m.set(keyOf(t), t.getBoundingClientRect().left - (box ? box.getBoundingClientRect().left - box.scrollLeft : 0) - (drawn ? 0 : slideOf(t)))
  }
  return m
}

/** Slide the tabs that moved from where they were. Reduced motion and keyboard-driven changes jump, as everywhere else. */
export function playFlip(root: HTMLElement, deltas: ReadonlyMap<string, number>): void {
  if (!deltas.size || reduceMotion() || keyDriven()) return
  const dur = motionMs('--dur-snap', 160), easing = motionToken('--ease-out', 'ease-out')
  for (const t of root.querySelectorAll<HTMLElement>('.bs-tab[data-tab-id]')) {
    const d = deltas.get(keyOf(t))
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

// Drag (Chrome's tab_drag_controller): a press is a drag after 10 px, the slot is re-evaluated every 16 px of horizontal travel, and the tab detaches into its own window once the pointer is more than 15 px above or below the strip.
export const DRAG_MIN = 10, DRAG_STEP = 16, DETACH_MAGNET = 15
export const dragStarted = (x0: number, y0: number, x: number, y: number): boolean => Math.hypot(x - x0, y - y0) >= DRAG_MIN
export const shouldDetach = (y: number, top: number, bottom: number): boolean => y < top - DETACH_MAGNET || y > bottom + DETACH_MAGNET

/** The index `from` would take in `ids` if dropped on `over` (the far half when `after`); a pinned tab stays among the pinned, an unpinned one among the rest. */
export function dropSlot(ids: readonly string[], from: string, over: string, after: boolean, pinned: ReadonlySet<string>): number {
  const rest = ids.filter((x) => x !== from), at = rest.indexOf(over)
  if (at < 0) return ids.indexOf(from)
  const n = ids.filter((x) => pinned.has(x)).length, slot = at + (after ? 1 : 0)
  return pinned.has(from) ? Math.min(slot, n - 1) : Math.max(slot, n)
}

/** Which way each neighbour slides to open the dragged tab's new slot: -1 left, +1 right (by the dragged tab's width). */
export function shiftSigns(ids: readonly string[], from: string, slot: number): Map<string, -1 | 1> {
  const i = ids.indexOf(from), out = new Map<string, -1 | 1>()
  if (i < 0 || slot === i) return out
  if (slot > i) for (const id of ids.slice(i + 1, slot + 1)) out.set(id, -1)
  else for (const id of ids.slice(slot, i)) out.set(id, 1)
  return out
}

/** Live displacement while a tab is dragged along the strip. `bands`: the ends of each group's band (lib/tabGroups.ts bandShift; browserstrip.css draws them). Reduced motion shows the drop line only. */
export function previewShift(root: HTMLElement, signs: ReadonlyMap<string, -1 | 1>, w: number, bands: ReadonlyMap<string, { left: number; right: number }>): void {
  if (reduceMotion()) return
  root.dataset.liveDrag = ''
  for (const t of root.querySelectorAll<HTMLElement>('.bs-tab[data-tab-id]')) {
    const s = signs.get(t.dataset.tabId!)
    t.style.transform = s ? `translateX(${s * w}px)` : ''
  }
  for (const u of root.querySelectorAll<HTMLElement>('.bs-ug')) {
    const b = bands.get(u.dataset.gid ?? '')
    u.style.setProperty('--slide-l', `${(b?.left ?? 0) * w}px`); u.style.setProperty('--slide-r', `${(b?.right ?? 0) * w}px`)
  }
}

/** End the displacement. On a drop the tabs jump (the FLIP that follows slides them from where they sat). */
export function clearShift(root: HTMLElement): void {
  delete root.dataset.liveDrag
  for (const t of root.querySelectorAll<HTMLElement>('.bs-tab[data-tab-id]')) { t.style.transition = 'none'; t.style.transform = ''; void t.offsetWidth; t.style.transition = '' }
  for (const u of root.querySelectorAll<HTMLElement>('.bs-ug')) { u.style.removeProperty('--slide-l'); u.style.removeProperty('--slide-r') }
}

/** A closing tab fades and shrinks where it stood while its neighbours slide in. */
export function collapseGhost(el: HTMLElement): void {
  if (reduceMotion() || keyDriven() || !el.parentElement) return
  const r = el.getBoundingClientRect(), g = el.cloneNode(true) as HTMLElement
  g.removeAttribute('data-tab-id'); g.setAttribute('aria-hidden', 'true'); g.inert = true
  Object.assign(g.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', pointerEvents: 'none', zIndex: '5' })
  el.parentElement.appendChild(g)
  g.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.85)' }], { duration: motionMs('--dur-snap', 160), easing: motionToken('--ease-out', 'ease-out') }).finished.then(() => g.remove(), () => g.remove())
}
