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

/** The one composer box, used by the Bot chat and every plugin's session composer: `top` (chips, attachments, notices), the text field as children, then a bottom row of `left` (attachments and stash) and `right` (permissions, model, effort and context) with `send` last. Controls bring the classes `cshell-icon`, `cshell-txt` (plus `cshell-perm` / `cshell-model`) and `cshell-send` so both look identical. */
export const ComposerShell = forwardRef<HTMLElement, Omit<HTMLAttributes<HTMLElement>, 'children'> & { as?: 'form' | 'div'; /** Extra class on the bottom row (a stable hook for callers' tests and styles). */ barClass?: string; dragging?: boolean; /** One line: `left`, the text and `right` + `send` side by side; the box grows with the text. */ inline?: boolean; top?: ReactNode; left?: ReactNode; right?: ReactNode; send?: ReactNode; children: ReactNode }>(
  function ComposerShell({ as = 'div', barClass = '', className = '', dragging, inline, top, left, right, send, children, ...rest }, ref) {
    const T = as as 'div'
    const glass = useGlass()
    return (
      <T ref={ref as React.Ref<HTMLDivElement>} className={`cshell ${glass ? 'cshell-glass g-capsule ' : ''}${className}${inline ? ' cshell-inline' : ''}${dragging ? ' dragging' : ''}`} {...(rest as HTMLAttributes<HTMLDivElement>)}>
        {top}
        {children}
        <div className={`cshell-bar ${barClass}`}>
          <div className="cshell-left">{glass ? roundify(left) : left}</div>
          <div className="cshell-right">{right}{glass ? roundify(send) : send}</div>
        </div>
      </T>
    )
  },
)
