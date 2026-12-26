import { forwardRef, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { Button } from '../ui'
import { ctxLevel } from '../lib/contextRing'

/** The composer's context dial: a ring that fills with how full the context window is, in the Bot chat and the coding session composer alike. `children` is a popover that sits above it (the Bot's breakdown); `tip` is the hover text where no popover shows on hover. */
export const ContextRing = forwardRef<HTMLDivElement, Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'> & { pct: number; tip?: string; expanded?: boolean; popup?: 'dialog'; onPress?(): void; children?: ReactNode }>(
  function ContextRing({ pct, tip, expanded, popup, onPress, children, ...rest }, ref) {
    const level = ctxLevel(pct)
    return (
      <div className="ctx" ref={ref} {...rest}>
        <Button variant="ghost" size="sm" className={`ctx-btn ${level}`} tip={tip} aria-label={`Context ${pct}% full${level === 'bad' ? ', nearly full' : level === 'warn' ? ', running low' : ''}`} aria-expanded={expanded} aria-haspopup={popup} onClick={onPress}>
          <span className="ctx-ring" aria-hidden="true" style={{ '--pct': `${pct}%` } as CSSProperties} />
        </Button>
        {children}
      </div>
    )
  },
)
