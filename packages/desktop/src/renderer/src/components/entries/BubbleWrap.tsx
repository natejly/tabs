import type { ReactNode } from 'react'
import type { Side } from '../../lib/bubbles'

/** Wraps a message in a bubble row (CSS in styles.css, `.bub`). */
export function BubbleWrap({ side, tail, className = '', children }: { side: NonNullable<Side>; tail: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={`bub bub-${side}${tail ? ' bub-tail' : ''}${className ? ` ${className}` : ''}`}>
      {children}
    </div>
  )
}
