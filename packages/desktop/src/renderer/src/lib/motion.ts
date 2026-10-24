import { flushSync } from 'react-dom'

export const reduceMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

type VTDoc = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }

/**
 * Apply a layout change. The View Transitions API springs tiles that share a
 * view-transition-name (appear, move, resize, close). Reduced motion, or a
 * browser without the API, applies the change immediately.
 */
export function withMotion(update: () => void): void {
  const start = typeof document === 'undefined' ? undefined : (document as VTDoc).startViewTransition?.bind(document)
  if (reduceMotion() || !start) { update(); return }
  start(() => { flushSync(update) })
}
