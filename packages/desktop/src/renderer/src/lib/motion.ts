import { useLayoutEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/** The system's Reduce Motion, or the app's own off switch (Panel animations at 0, lib/appearance.ts). */
export const reduceMotion = (): boolean =>
  (typeof document !== 'undefined' && !!document.documentElement?.hasAttribute?.('data-motion-off')) ||
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)

/** The owner last acted with the keyboard (lib/inputMode.ts). Keyboard-driven changes never animate. */
export const keyDriven = (): boolean =>
  typeof document !== 'undefined' && document.documentElement.dataset.input === 'key'

/** A motion token from motion.css, for WAAPI calls that cannot read var(). */
export function motionToken(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}
export const motionMs = (name: string, fallback: number): number => parseFloat(motionToken(name, `${fallback}ms`)) || fallback

type VTDoc = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }

/**
 * Apply a layout change. The View Transitions API springs tiles that share a
 * view-transition-name (appear, move, resize, close). Reduced motion, a
 * keyboard shortcut, or a browser without the API applies the change immediately.
 */
export function withMotion(update: () => void): void {
  const start = typeof document === 'undefined' ? undefined : (document as VTDoc).startViewTransition?.bind(document)
  if (reduceMotion() || keyDriven() || !start) { update(); return }
  start(() => { flushSync(update) })
}

/**
 * A closing dialog's dim and card fade away; its content is gone at once. The ghost is two empty boxes (no text, roles or classes), so it takes
 * no click, focus or test locator. Call from a layout-effect cleanup, while the dialog is still in the page. Closing by keyboard is instant.
 */
export function fadeAway(scrim: HTMLElement, panel: HTMLElement): void {
  if (reduceMotion() || keyDriven() || typeof scrim.animate !== 'function') return
  const r = panel.getBoundingClientRect(), from = getComputedStyle(panel), dim = getComputedStyle(scrim)
  const ghost = document.createElement('div'), card = document.createElement('div')
  ghost.setAttribute('aria-hidden', 'true'); ghost.dataset.ghost = ''
  ghost.style.cssText = `position:fixed;inset:0;pointer-events:none;-webkit-app-region:no-drag;z-index:${dim.zIndex};background:${dim.backgroundColor}`
  card.style.cssText = `position:fixed;box-sizing:border-box;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;background:${from.backgroundColor};border:${from.borderTopWidth} ${from.borderTopStyle} ${from.borderTopColor};border-radius:${from.borderTopLeftRadius};box-shadow:${from.boxShadow}`
  ghost.append(card)
  const ms = motionMs('--dur-close', 120), easing = motionToken('--ease-out', 'ease-out')
  queueMicrotask(() => {
    if (scrim.isConnected || document.querySelector('.ui-scrim')) return // still open (StrictMode), or another dialog took its place
    document.body.append(ghost)
    const done = () => ghost.remove()
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing, fill: 'forwards' }).finished.then(done, done)
    setTimeout(done, ms + 200) // a window that is not painting never finishes an animation
  })
}

/** Rows of a short list: a new one fades in and the others slide to their new place; a removed one goes at once. Transform and opacity only, never on first fill, by keyboard or for a long list. */
export function useRowMotion<T extends HTMLElement>(): RefObject<T> {
  const ref = useRef<T>(null)
  const tops = useRef(new Map<Element, number>())
  useLayoutEffect(() => {
    const rows = [...(ref.current?.children ?? [])] as HTMLElement[]
    const before = tops.current
    tops.current = new Map(rows.map((el) => [el, el.offsetTop]))
    if (!before.size || rows.length > ROW_CAP || reduceMotion() || keyDriven()) return
    const options = { duration: motionMs('--dur-enter', 200), easing: motionToken('--ease-out', 'ease-out') }
    for (const el of rows) {
      const was = before.get(el)
      if (was === undefined) el.animate([{ opacity: 0 }, { opacity: 1 }], options)
      else if (was !== el.offsetTop) el.animate([{ transform: `translateY(${was - el.offsetTop}px)` }, { transform: 'none' }], options)
    }
  })
  return ref
}
const ROW_CAP = 40
