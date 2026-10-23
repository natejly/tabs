import type { ReactNode } from 'react'
import type { Side } from '../../lib/bubbles'

/** Wraps a message in a bubble row (CSS in styles.css, `.bub`). Focusable so tap/focus reveals the time like hover does. */
export function BubbleWrap({ side, tail, at, className = '', children }: { side: NonNullable<Side>; tail: boolean; at: number; className?: string; children: ReactNode }) {
  const d = new Date(at)
  return (
    <div className={`bub bub-${side}${tail ? ' bub-tail' : ''}${className ? ` ${className}` : ''}`} tabIndex={0}>
      {children}
      {tail && <time className="bub-time" dateTime={d.toISOString()}>{d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>}
    </div>
  )
}
