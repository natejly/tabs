/*
 * Ported from Astryx (MIT, Copyright (c) 2026 Meta Platforms, Inc.), commit 484f7afb:
 *   packages/core/src/Tooltip/useTooltip.tsx, Tooltip.tsx   hover delay, keyboard focus shows at once, Escape dismisses without closing the layer under it (WCAG 1.4.13), aria-describedby
 * Changes: React 18 (`cloneElement` ref via forwardRef composition, no `use()`), the hover delay is 400 ms (component sheet) not 200, no hover bridge or touch path,
 * placement is JS (position.ts), skin is ui/primitives.css. See THIRD_PARTY_NOTICES.md.
 */
import { cloneElement, useCallback, useEffect, useLayoutEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePlacement, type Side } from './position'
import { cx, mergeRefs } from './util'

// Focus handed back after Escape closes a layer is not a keyboard visit: no tip (it would sit over the rail until the next Escape).
let lastEscape = 0
if (typeof document !== 'undefined') document.addEventListener('keydown', (e) => { if (e.key === 'Escape') lastEscape = Date.now() }, true)

// Chrome's hover card: the first one waits the delay, one opened right after another shows at once.
let lastCardHide = 0
const CARD_GRACE = 500
let lastCardPos: { x: number; y: number } | null = null // where the last card sat: the next one slides from there (Chrome's 200 ms hover-card slide)
const SLIDE_MS = 200

export type TooltipProps = {
  /** A hover card (rich label, wider, slides and fades in): after the first, the next one opens at once. */
  card?: boolean
  /** What the tooltip says. */
  label: ReactNode
  side?: 'top' | 'bottom' | 'right' | 'left'
  /** Optional key hint drawn after the label, e.g. `⌘K`. */
  shortcut?: string
  /** Hover delay in ms before it appears (keyboard focus is immediate), or a function of the trigger (a card's delay follows its tab's width). Default 400. */
  delay?: number | ((anchor: HTMLElement) => number)
  children: ReactElement
}

/**
 * Tooltip for icon-only controls: appears after a hover delay or at once on keyboard focus, never on click, closes on Escape, scroll or blur, and names itself to the trigger with `aria-describedby`. Keep `aria-label` on the child.
 * @example
 * <Tooltip label="Rename" shortcut="⌘R"><Button icon="edit" aria-label="Rename" /></Tooltip>
 */
export function Tooltip({ label, side = 'bottom', shortcut, delay = 400, card, children }: TooltipProps) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const anchor = useRef<HTMLElement | null>(null)
  const tip = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const shown = useRef<{ x: number; y: number } | null>(null)
  const hide = useCallback(() => { clearTimeout(timer.current); setOpen((o) => { if (o && card) { lastCardHide = Date.now(); lastCardPos = shown.current } return false }) }, [card])
  const later = useCallback(() => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(true), card && Date.now() - lastCardHide < CARD_GRACE ? 0 : typeof delay === 'function' ? delay(anchor.current!) : delay) }, [delay, card])
  useEffect(() => () => clearTimeout(timer.current), [])
  // Escape dismisses the tooltip and is consumed, so a dialog under it stays open until the next press (Astryx useTooltip).
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); hide() } }
    const away = () => hide()
    const moved = (e: PointerEvent) => { if (!anchor.current?.contains(e.target as Node)) hide() } // a missed pointerleave must not leave a tip stuck (fix/focus-copy found this on Tip)
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('pointermove', moved, true)
    window.addEventListener('blur', away)
    window.addEventListener('scroll', away, true)
    return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', away, true); document.removeEventListener('pointermove', moved, true); window.removeEventListener('blur', away); window.removeEventListener('scroll', away, true) }
  }, [open, hide])
  const place = usePlacement(tip, anchor, { active: open, side: side as Side, align: 'center', offset: 8 })
  shown.current = place ? { x: place.x, y: place.y } : null
  const slid = useRef(false)
  useLayoutEffect(() => { // a card opened right after another slides over from where that one was
    if (!open) { slid.current = false; return }
    if (!card || !place || slid.current) return
    slid.current = true
    const from = lastCardPos
    if (!from || Date.now() - lastCardHide > CARD_GRACE || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const el = tip.current
    if (!el) return
    el.style.animation = 'none'
    el.animate([{ transform: `translate(${from.x - place.x}px, ${from.y - place.y}px)` }, { transform: 'none' }], { duration: SLIDE_MS, easing: 'cubic-bezier(.2,0,0,1)' })
  }, [open, card, place])
  const p = children.props as Record<string, ((e: never) => void) | undefined>
  const described = (children.props as { 'aria-describedby'?: string })['aria-describedby']
  if (label === undefined || label === null || label === false || label === '') return children // no text, no tooltip (a conditional label)
  return (
    <>
      {cloneElement(children as ReactElement<Record<string, unknown>>, {
        ref: mergeRefs(anchor, (children as unknown as { ref?: never }).ref),
        'aria-describedby': open ? [described, id].filter(Boolean).join(' ') : described,
        onPointerEnter: (e: never) => { p.onPointerEnter?.(e); later() },
        onPointerLeave: (e: never) => { p.onPointerLeave?.(e); hide() },
        onFocus: (e: React.FocusEvent<HTMLElement>) => { p.onFocus?.(e as never); if (Date.now() - lastEscape > 400 && e.currentTarget.matches(':focus-visible')) { clearTimeout(timer.current); setOpen(true) } },
        onBlur: (e: never) => { p.onBlur?.(e); hide() },
        onClick: (e: never) => { hide(); p.onClick?.(e) },
      })}
      {open && !(children.props as { 'aria-expanded'?: boolean | 'true' })['aria-expanded'] && createPortal( // a trigger whose menu is open says nothing: the tip would sit on the menu's first row
        <div ref={tip} id={id} role="tooltip" data-ui-layer className={cx('ui-tip', card && 'ui-tip-card', place?.side)} style={{ left: place?.x ?? 0, top: place?.y ?? 0 }}>
          {label}{shortcut && <kbd className="ui-kbd">{shortcut}</kbd>}
        </div>, document.body)}
    </>
  )
}
