import { Children, cloneElement, forwardRef, isValidElement, type HTMLAttributes, type ReactNode } from 'react'
import { useGlass } from '../lib/glass'
import './composer-shell.css'

/** Liquid Glass: the round glass classes for the icon and send buttons of any composer (plugins included), so callers need not know about the option. Looks through wrappers such as Tip. */
function roundify(n: ReactNode): ReactNode {
  const one = (c: ReactNode): ReactNode => {
    if (!isValidElement<{ className?: string; children?: ReactNode }>(c)) return c
    const cn = c.props.className ?? ''
    if (/\bcshell-(icon|send)\b/.test(cn)) return /\bg-round\b/.test(cn) ? c : cloneElement(c, { className: `${cn} g-round${/\bcshell-send\b/.test(cn) ? ' accent' : ''}` })
    const ch = c.props.children
    if (!ch) return c
    return cloneElement(c, undefined, Array.isArray(ch) ? Children.map(ch, one) : one(ch)) // a lone child stays a lone child (Tip reads its props)
  }
  return Array.isArray(n) ? Children.map(n, one) : one(n)
}

/** The one composer box, used by the Bot chat and every plugin's session composer: `top` (chips, attachments, notices), the text field as children, then a bottom row of `left` ([+] permissions ...) and `right` (context, model and effort) with `send` last. Controls bring the classes `cshell-icon`, `cshell-txt` (plus `cshell-perm` / `cshell-model`) and `cshell-send` so both look identical. */
export const ComposerShell = forwardRef<HTMLElement, Omit<HTMLAttributes<HTMLElement>, 'children'> & { as?: 'form' | 'div'; /** Extra class on the bottom row (a stable hook for callers' tests and styles). */ barClass?: string; dragging?: boolean; top?: ReactNode; left?: ReactNode; right?: ReactNode; send?: ReactNode; children: ReactNode }>(
  function ComposerShell({ as = 'div', barClass = '', className = '', dragging, top, left, right, send, children, ...rest }, ref) {
    const T = as as 'div'
    const glass = useGlass()
    // Liquid Glass: the Messages layout, [lead round] [capsule: top + field] [trail], with model/effort/context pills in a meta row above. Same slots, same props.
    if (glass) return (
      <T ref={ref as React.Ref<HTMLDivElement>} className={`cshell cshell-glass ${className}${dragging ? ' dragging' : ''}`} {...(rest as HTMLAttributes<HTMLDivElement>)}>
        <div className={`cshell-meta ${barClass}`}>{right}</div>
        <div className="cshell-row">
          <div className="cshell-lead">{roundify(left)}</div>
          <div className="cshell-field g-capsule">{top}{children}</div>
          <div className="cshell-trail">{roundify(send)}</div>
        </div>
      </T>
    )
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
