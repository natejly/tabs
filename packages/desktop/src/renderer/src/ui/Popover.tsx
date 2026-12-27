/*
 * MIT-licensed parts (THIRD_PARTY_NOTICES.md); sources:
 *   packages/core/src/Popover/Popover.tsx, usePopover.tsx   anchored layer, focus moves in and returns, Escape and outside press dismiss the top-most layer only
 * Changes: React 18, JS placement with flip and shift (position.ts) instead of CSS anchor positioning, no bottom-sheet or touch presentation,
 * one surface (radius 16, padding 8, one shadow) in ui/primitives.css. See THIRD_PARTY_NOTICES.md.
 */
import { forwardRef, useId, useRef, useState, type CSSProperties, type KeyboardEventHandler, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss, useFocusTrap } from './hooks'
import { usePlacement, type Align, type Side } from './position'
import { cx, mergeRefs } from './util'

export type PopoverProps = {
  /** Element to sit against, or a fixed point (context menu). */
  anchor: RefObject<HTMLElement | null> | { x: number; y: number }
  onClose: () => void
  /** Preferred side; flips when it does not fit. Default bottom. */
  side?: Side
  align?: Align
  /** Gap to the anchor in px. Default 4. */
  offset?: number
  /** Make the panel at least as wide as its anchor (selects, comboboxes). */
  sameWidth?: boolean
  /** Never taller than this (px), however much room there is. */
  maxHeight?: number
  role?: 'dialog' | 'menu' | 'listbox' | 'group'
  /** Accessible name. */
  label?: string
  /** Tab wraps inside the panel (default true). Menus pass false: Tab closes them. */
  trapFocus?: boolean
  /** Move focus into the panel when it opens (default true). Comboboxes keep focus in their input. */
  takeFocus?: boolean
  /** `auto` focuses `[data-autofocus]`, the first field or the first Tab stop; `panel` focuses the panel itself (menus then pick their own item). */
  focus?: 'auto' | 'panel'
  className?: string
  style?: CSSProperties
  id?: string
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>
  children: ReactNode
}

/**
 * Anchored overlay panel: portaled, placed on its anchor with flip and shift inside the viewport, closes on Escape or an outside press, moves focus in and puts it back on close.
 * Mount it to open it, unmount to close.
 * @example
 * {open && <Popover anchor={btnRef} onClose={() => setOpen(false)} role="dialog" label="Filters">…</Popover>}
 */
export const Popover = forwardRef<HTMLDivElement, PopoverProps>(function Popover({ anchor, onClose, side = 'bottom', align = 'start', offset, sameWidth, maxHeight = Infinity, role = 'dialog', label, trapFocus = true, takeFocus = true, focus = 'auto', className, style, id, onKeyDown, children }, ref) {
  const panel = useRef<HTMLDivElement>(null)
  const isEl = 'current' in anchor
  useDismiss({ active: true, onDismiss: onClose, inside: isEl ? [panel, anchor] : [panel] })
  useFocusTrap(panel, { active: takeFocus, wrap: trapFocus, initialFocus: focus === 'panel' ? panel : undefined })
  const p = usePlacement(panel, anchor, { active: true, side, align, offset, sameWidth })
  const cap = Math.min(maxHeight, p?.maxHeight ?? Infinity)
  return createPortal(
    <div
      ref={mergeRefs(panel, ref)} id={id} role={role} aria-label={label} tabIndex={-1} data-ui-layer data-side={p?.side}
      className={cx('ui-pop', 'g-surface', className)} onKeyDown={onKeyDown}
      style={{ ...style, left: p?.x ?? 0, top: p?.y ?? 0, maxHeight: Number.isFinite(cap) ? cap : undefined, transformOrigin: p?.origin }} // placed in a layout effect, so the first paint is already in position
    >{children}</div>, document.body)
})

/**
 * A trigger that opens a Popover under it: owns the open state, sets `aria-haspopup`, `aria-expanded` and `aria-controls` on the trigger, and hands `content` a `close` function.
 * @example
 * <PopoverTrigger label="Version history" content={() => <ul>…</ul>}>{(p) => <Button {...p} variant="ghost" size="sm">History</Button>}</PopoverTrigger>
 */
export function PopoverTrigger({ label, side, align, role = 'dialog', className, content, children }: {
  /** Accessible name of the popover. */
  label: string
  side?: Side
  align?: Align
  role?: 'dialog' | 'group'
  className?: string
  content: (close: () => void) => ReactNode
  children: (p: { ref: RefObject<HTMLButtonElement>; 'aria-haspopup': 'dialog' | 'true'; 'aria-expanded': boolean; 'aria-controls'?: string; onClick: () => void }) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const id = useId()
  const close = () => setOpen(false)
  return (
    <>
      {children({ ref, 'aria-haspopup': role === 'group' ? 'true' : 'dialog', 'aria-expanded': open, 'aria-controls': open ? id : undefined, onClick: () => setOpen((o) => !o) })}
      {open && <Popover id={id} anchor={ref} onClose={close} side={side} align={align} role={role} label={label} className={className}>{content(close)}</Popover>}
    </>
  )
}
