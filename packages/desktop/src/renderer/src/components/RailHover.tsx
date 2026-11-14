import { cloneElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** The rail's Bot hover card: the Bot's name and status word, plus "Open beside" (its Main chat in a pane to the right). Like Tip, but the pointer can move onto it. */
export function RailHover({ label, onBeside, children }: { label: ReactNode; onBeside(): void; children: ReactElement }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const ref = useRef<HTMLElement>(null)
  const timer = useRef(0)
  const p = children.props as Record<string, ((e: never) => void) | undefined>
  const show = () => {
    clearTimeout(timer.current)
    const r = ref.current?.getBoundingClientRect()
    if (r) setPos({ x: r.right + 10, y: r.top + r.height / 2 })
  }
  const hide = () => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setPos(null), 140) }
  const close = () => { clearTimeout(timer.current); setPos(null) }
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <>
      {cloneElement(children as ReactElement<Record<string, unknown>>, {
        ref,
        onMouseEnter: (e: never) => { p.onMouseEnter?.(e); show() },
        onMouseLeave: (e: never) => { p.onMouseLeave?.(e); hide() },
        onFocus: (e: React.FocusEvent<HTMLElement>) => { p.onFocus?.(e as never); if (e.currentTarget.matches(':focus-visible')) show() },
        onBlur: (e: never) => { p.onBlur?.(e); hide() },
        onClick: (e: never) => { close(); p.onClick?.(e) },
        onDragStart: (e: never) => { close(); p.onDragStart?.(e) },
      })}
      {pos && createPortal(
        <div className="tip right rail-hover" role="group" style={{ left: pos.x, top: pos.y }} onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={hide}>
          {label}
          <button type="button" className="btn sm rail-hover-beside" onClick={() => { close(); onBeside() }}>Open beside</button>
        </div>, document.body)}
    </>
  )
}
