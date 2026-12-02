/*
 * Focus helpers shared by every primitive. Pure functions first (tested in node), DOM helpers second.
 *
 * Ported from Astryx (MIT, Copyright (c) 2026 Meta Platforms, Inc.), commit 484f7afb:
 *   packages/core/src/hooks/focusableSelector.ts   FOCUSABLE_SELECTOR
 *   packages/core/src/hooks/useFocusTrap.ts        isVisiblyFocusable, getFocusableElements, collapseRadioGroups, Tab wrap and "refused focus" rule
 *   packages/core/src/hooks/useListFocus.ts        findItemIndex (skip disabled, optional wrap)
 * Changes: no shadow-DOM or <dialog> branches, no shared-realm state, no StyleX. See THIRD_PARTY_NOTICES.md.
 */

/**
 * Elements the browser puts in the tab order (buttons, links, fields, [tabindex], contenteditable, media with controls, iframes, summaries).
 * @example
 * root.querySelectorAll(FOCUSABLE_SELECTOR)
 */
export const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], area[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]):not([disabled]), [contenteditable]:not([contenteditable="false"]), audio[controls], video[controls], iframe, details > summary:first-child'

/** True when the element is perceivable: not hidden, not inert, not aria-hidden, not display:none or visibility:hidden. */
export function isVisiblyFocusable(el: HTMLElement): boolean {
  if (el.closest('[inert]') || el.hidden || el.closest('[hidden]') || el.closest('[aria-hidden="true"]')) return false
  const s = el.ownerDocument.defaultView?.getComputedStyle(el)
  return !(s && (s.visibility === 'hidden' || s.display === 'none'))
}

const radioName = (el: Element) => (el.matches('input[type="radio"][name]') ? (el as HTMLInputElement).name || null : null)
const sameGroup = (a: Element, b: Element) => { const n = radioName(a); return n != null && n === radioName(b) && (a as HTMLInputElement).form === (b as HTMLInputElement).form }

/** Drops the native radios the browser skips for Tab: in a named group only the focused or checked one is a stop. */
export function collapseRadioGroups(els: HTMLElement[], active: Element | null): HTMLElement[] {
  return els.filter((el) => {
    if (radioName(el) == null) return true
    if (active && sameGroup(el, active)) return el === active
    return (el as HTMLInputElement).checked || !els.some((o) => sameGroup(el, o) && (o as HTMLInputElement).checked)
  })
}

/**
 * Every Tab stop inside `root`, in document order.
 * @example
 * getFocusable(panel)[0]?.focus()
 */
export function getFocusable(root: HTMLElement): HTMLElement[] {
  return collapseRadioGroups(Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isVisiblyFocusable), root.ownerDocument.activeElement)
}

/**
 * Where a Tab press should go inside a trap. `null` means "let the browser move focus" (it is already between the ends);
 * otherwise the index to focus. `active` is the index of the focused stop, or -1 when focus is on the container or outside it.
 * @example
 * tabTarget(items.length, activeIndex, e.shiftKey) // index to focus, or null to let the browser move
 */
export function tabTarget(count: number, active: number, shift: boolean): number | null {
  if (count === 0) return -1 // nothing to land on: caller keeps focus on the container
  if (shift) return active <= 0 ? count - 1 : null
  return active === -1 || active === count - 1 ? 0 : null
}

/**
 * Next index from `start` stepping by `step` that `skip` does not pass over; wraps when `wrap`; -1 when none.
 * @example
 * findItemIndex(items.length, i + 1, 1, true, (k) => items[k].disabled)
 */
export function findItemIndex(count: number, start: number, step: 1 | -1, wrap: boolean, skip: (i: number) => boolean = () => false): number {
  if (count === 0) return -1
  let i = start
  for (let n = 0; n < count; n++) {
    if (i < 0 || i >= count) {
      if (!wrap) return -1
      i = (i + count) % count
    }
    if (!skip(i)) return i
    i += step
  }
  return -1
}

export type RovingKey = 'ArrowDown' | 'ArrowUp' | 'ArrowRight' | 'ArrowLeft' | 'Home' | 'End'
/**
 * The index a roving-focus list moves to for `key`, or -1 when the key is not a navigation key for this orientation (or nothing is enabled).
 * `orientation: 'both'` takes all four arrows. Home and End never wrap. Disabled items are skipped.
 * @example
 * rovingTarget(e.key, current, count, { orientation: 'vertical', wrap: true })
 */
export function rovingTarget(key: string, current: number, count: number, o: { orientation: 'vertical' | 'horizontal' | 'both'; wrap: boolean; skip?: (i: number) => boolean }): number {
  const fwd = key === 'ArrowDown' ? o.orientation !== 'horizontal' : key === 'ArrowRight' ? o.orientation !== 'vertical' : false
  const back = key === 'ArrowUp' ? o.orientation !== 'horizontal' : key === 'ArrowLeft' ? o.orientation !== 'vertical' : false
  if (key === 'Home') return findItemIndex(count, 0, 1, false, o.skip)
  if (key === 'End') return findItemIndex(count, count - 1, -1, false, o.skip)
  if (!fwd && !back) return -1
  const from = current < 0 ? (fwd ? 0 : count - 1) : current + (fwd ? 1 : -1)
  const hit = findItemIndex(count, from, fwd ? 1 : -1, o.wrap, o.skip)
  return hit
}

/** Focuses `el`; true when it actually took focus (an inert or hidden target refuses). */
export function tryFocus(el: HTMLElement | null | undefined): boolean {
  try { el?.focus({ preventScroll: true }) } catch { /* some elements throw */ }
  return !!el && el.ownerDocument.activeElement === el
}
