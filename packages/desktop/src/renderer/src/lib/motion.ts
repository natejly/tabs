import { flushSync } from 'react-dom'

export const reduceMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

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
