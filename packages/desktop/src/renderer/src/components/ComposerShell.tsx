import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import './composer-shell.css'

/** The one composer box, used by the Bot chat and every plugin's session composer: `top` (chips, attachments, notices), the text field as children, then a bottom row of `left` ([+] permissions ...) and `right` (context, model and effort) with `send` last. Controls bring the classes `cshell-icon`, `cshell-txt` (plus `cshell-perm` / `cshell-model`) and `cshell-send` so both look identical. */
export const ComposerShell = forwardRef<HTMLElement, Omit<HTMLAttributes<HTMLElement>, 'children'> & { as?: 'form' | 'div'; /** Extra class on the bottom row (a stable hook for callers' tests and styles). */ barClass?: string; dragging?: boolean; top?: ReactNode; left?: ReactNode; right?: ReactNode; send?: ReactNode; children: ReactNode }>(
  function ComposerShell({ as = 'div', barClass = '', className = '', dragging, top, left, right, send, children, ...rest }, ref) {
    const T = as as 'div'
    return (
      <T ref={ref as React.Ref<HTMLDivElement>} className={`cshell ${className}${dragging ? ' dragging' : ''}`} {...(rest as HTMLAttributes<HTMLDivElement>)}>
        {top}
        {children}
        <div className={`cshell-bar ${barClass}`}>
          <div className="cshell-left">{left}</div>
          <div className="cshell-right">{right}{send}</div>
        </div>
      </T>
    )
  },
)
