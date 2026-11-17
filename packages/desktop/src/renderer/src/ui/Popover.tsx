/*
 * Ported from Astryx (MIT, Copyright (c) 2026 Meta Platforms, Inc.), commit 484f7afb:
 *   packages/core/src/Popover/Popover.tsx, usePopover.tsx   anchored layer, focus moves in and returns, Escape and outside press dismiss the top-most layer only
 * Changes: React 18, JS placement with flip and shift (position.ts) instead of CSS anchor positioning, no bottom-sheet or touch presentation,
 * one surface (radius 16, padding 8, one shadow) in ui/primitives.css. See THIRD_PARTY_NOTICES.md.
 */
import { forwardRef, useRef, type CSSProperties, type KeyboardEventHandler, type ReactNode, type RefObject } from 'react'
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
export const Popover = forwardRef<HTMLDivElement, PopoverProps>(function Popover({ anchor, onClose, side = 'bottom', align = 'start', offset, sameWidth, role = 'dialog', label, trapFocus = true, takeFocus = true, focus = 'auto', className, style, id, onKeyDown, children }, ref) {
  const panel = useRef<HTMLDivElement>(null)
  const isEl = 'current' in anchor
  useDismiss({ active: true, onDismiss: onClose, inside: isEl ? [panel, anchor] : [panel] })
  useFocusTrap(panel, { active: takeFocus, wrap: trapFocus, initialFocus: focus === 'panel' ? panel : undefined })
  const p = usePlacement(panel, anchor, { active: true, side, align, offset, sameWidth })
  return createPortal(
    <div
      ref={mergeRefs(panel, ref)} id={id} role={role} aria-label={label} tabIndex={-1} data-ui-layer data-side={p?.side}
      className={cx('ui-pop', className)} onKeyDown={onKeyDown}
      style={{ ...style, left: p?.x ?? 0, top: p?.y ?? 0, maxHeight: p?.maxHeight }} // placed in a layout effect, so the first paint is already in position
    >{children}</div>, document.body)
})
