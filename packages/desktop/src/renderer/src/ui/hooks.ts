/*
 * Behaviour hooks shared by the primitives: layer stack with dismissal (Escape and outside press), focus trap, scroll lock, inert background, roving focus.
 *
 * Ported from Astryx (MIT, Copyright (c) 2026 Meta Platforms, Inc.), commit 484f7afb:
 *   packages/core/src/hooks/useFocusTrap.ts          initial focus, Tab wrap, return focus, "only the innermost trap answers"
 *   packages/core/src/Layer/useLayerDismissal.ts     one stack: Escape and outside press go to the top-most layer only
 *   packages/core/src/hooks/rootScrollStyles.ts      ref-counted scroll lock with scrollbar-gutter compensation
 *   packages/core/src/hooks/useListFocus.ts          roving focus keys (see focus.ts)
 * Changes: no Layer provider or shadow-DOM support; the stack is a module array; `useId` is React 18's own (Astryx's shim is not needed). See THIRD_PARTY_NOTICES.md.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { getFocusable, rovingTarget, tabTarget, tryFocus } from './focus'

/** Layers that currently take Escape and outside presses, innermost last. */
const stack: symbol[] = []
/** True when `id` is the innermost open layer. */
export const isTopLayer = (id: symbol) => stack[stack.length - 1] === id
/**
 * True while any dismissible layer (dialog, menu, popover) is open.
 * @example
 * if (hasOpenLayer()) return // a menu or dialog is open: skip the global shortcut
 */
export const hasOpenLayer = () => stack.length > 0

/**
 * Closes a layer on Escape and on a press outside it, but only while it is the innermost layer: Escape in a menu inside a dialog closes the menu and leaves the dialog.
 * `inside` lists the elements a press may land on without dismissing (the layer itself, its trigger).
 * @example
 * useDismiss({ active: open, onDismiss: close, inside: [panelRef, triggerRef] })
 */
export function useDismiss(o: { active: boolean; onDismiss: () => void; inside: RefObject<Element | null>[]; /** 'not-in-fields': Escape typed in a text field, select or editable is the field's (Settings). */ escape?: boolean | 'not-in-fields'; outside?: boolean }): void {
  const cb = useRef(o.onDismiss)
  cb.current = o.onDismiss
  const inside = useRef(o.inside)
  inside.current = o.inside
  const { active, escape = true, outside = true } = o
  useEffect(() => {
    if (!active) return
    const id = Symbol('layer')
    stack.push(id)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !escape || !isTopLayer(id) || e.isComposing) return
      const t = e.target as HTMLElement
      if (t.closest?.('[data-records-keys]')) return // a button recording a shortcut: Escape is one of the keys it takes
      if (escape === 'not-in-fields' && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return
      e.preventDefault(); e.stopPropagation()
      cb.current()
    }
    const press = (e: PointerEvent) => {
      if (!outside || !isTopLayer(id)) return
      const t = e.target as Node | null
      if (t && inside.current.some((r) => r.current?.contains(t))) return
      cb.current()
    }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', press, true)
    return () => {
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', press, true)
      stack.splice(stack.indexOf(id), 1)
    }
  }, [active, escape, outside])
}

/** Traps are stacked too: only the newest one answers Tab. */
const traps: symbol[] = []

/** Where focus lands on open: `[data-autofocus]` or `[autofocus]`, else the first text field, else the first Tab stop that is not `[data-skip-initial]` (a dialog's Close button), else the container. */
export function initialTarget(el: HTMLElement): HTMLElement {
  const stops = getFocusable(el)
  return el.querySelector<HTMLElement>('[data-autofocus],[autofocus]') ?? el.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), select:not([disabled])') ?? stops.find((x) => !x.closest('[data-skip-initial]')) ?? stops[0] ?? el
}

/**
 * Keeps focus inside `ref` while `active`: moves focus in on open, wraps Tab and Shift+Tab at the ends,
 * pulls focus back if it escapes by keyboard, and returns it to the previously focused element on close.
 * @example
 * useFocusTrap(panelRef, { active: open })
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, o: { active: boolean; returnFocus?: boolean; initialFocus?: RefObject<HTMLElement | null>; /** false: Tab is left to the browser (menus close on Tab). Default true. */ wrap?: boolean }): void {
  const { active, returnFocus = true, wrap = true } = o
  const initial = useRef(o.initialFocus)
  initial.current = o.initialFocus
  // Remembered while rendering, before any effect runs: an inert-background effect declared earlier would otherwise blur the opener first and the trap would "return" focus to <body>.
  const opener = useRef<HTMLElement | null>(null)
  const wasActive = useRef(false)
  if (active && !wasActive.current && typeof document !== 'undefined') opener.current = document.activeElement as HTMLElement | null
  wasActive.current = active
  useLayoutEffect(() => {
    const el = ref.current
    if (!active || !el) return
    const id = Symbol('trap')
    traps.push(id)
    const doc = el.ownerDocument
    const prev = opener.current
    if (!el.contains(doc.activeElement)) tryFocus(initial.current?.current ?? initialTarget(el))
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !wrap || traps[traps.length - 1] !== id) return
      const items = getFocusable(el)
      const to = tabTarget(items.length, items.indexOf(doc.activeElement as HTMLElement), e.shiftKey)
      if (to === null) return
      if (to === -1) { e.preventDefault(); tryFocus(el); return }
      if (tryFocus(items[to])) e.preventDefault() // an inert target refuses focus: leave the press to the browser
    }
    const focusin = (e: FocusEvent) => {
      if (!wrap || traps[traps.length - 1] !== id || el.contains(e.target as Node)) return
      if (doc.documentElement.dataset.input === 'key') tryFocus(getFocusable(el)[0] ?? el) // a pointer press outside is the layer's own dismissal to handle
    }
    doc.addEventListener('keydown', key, true)
    doc.addEventListener('focusin', focusin)
    return () => {
      doc.removeEventListener('keydown', key, true)
      doc.removeEventListener('focusin', focusin)
      traps.splice(traps.indexOf(id), 1)
      const now = doc.activeElement
      if (returnFocus && prev?.isConnected && (!now || now === doc.body || el.contains(now))) tryFocus(prev)
    }
  }, [active, ref, returnFocus, wrap])
}

let locks = 0
let restore: (() => void) | null = null
/**
 * Stops the page behind a modal from scrolling; ref-counted so stacked dialogs release it once, and the scrollbar's width is kept so nothing jumps.
 * @example
 * useScrollLock(open)
 */
export function useScrollLock(active: boolean): void {
  useLayoutEffect(() => {
    if (!active) return
    if (locks++ === 0) {
      const b = document.body, prevOverflow = b.style.overflow, prevPad = b.style.paddingRight
      const gutter = window.innerWidth - document.documentElement.clientWidth
      b.style.overflow = 'hidden'
      if (gutter > 0) b.style.paddingRight = `${gutter}px`
      restore = () => { b.style.overflow = prevOverflow; b.style.paddingRight = prevPad }
    }
    return () => { if (--locks === 0) { restore?.(); restore = null } }
  }, [active])
}

const inerted = new Map<Element, number>()
/**
 * Makes everything outside the layer inert while it is open (no focus, no clicks, hidden from assistive tech), so a modal really is modal.
 * Siblings marked `data-ui-live` (the toast host) stay interactive. Ref-counted per element.
 * @example
 * useInertOutside(scrimRef, open)
 */
export function useInertOutside(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current
    if (!active || !el) return
    let host: HTMLElement = el // the portal child of <body> that holds the layer
    while (host.parentElement && host.parentElement !== document.body) host = host.parentElement
    const hit: Element[] = []
    for (const s of Array.from(document.body.children)) {
      if (s === host || s.hasAttribute('data-ui-live') || s.hasAttribute('data-ui-layer')) continue
      inerted.set(s, (inerted.get(s) ?? 0) + 1)
      s.setAttribute('inert', '')
      hit.push(s)
    }
    return () => {
      for (const s of hit) {
        const n = (inerted.get(s) ?? 1) - 1
        if (n <= 0) { inerted.delete(s); s.removeAttribute('inert') } else inerted.set(s, n)
      }
    }
  }, [ref, active])
}

/**
 * Arrow-key roving focus over `selector` items inside `ref`. Returns the keydown handler; skips `[aria-disabled=true]` and `:disabled` items and never wraps unless asked.
 * `onMove` runs after focus lands (a radio group selects on arrow, a menu does not).
 * @example
 * const onKeyDown = useRovingFocus(ref, { selector: '[role=radio]', orientation: 'horizontal' })
 */
export function useRovingFocus(ref: RefObject<HTMLElement | null>, o: { selector: string; orientation: 'vertical' | 'horizontal' | 'both'; wrap?: boolean; onMove?: (el: HTMLElement, index: number) => void }) {
  return useCallback((e: ReactKeyboardEvent) => {
    const root = ref.current
    if (!root || e.altKey || e.ctrlKey || e.metaKey) return
    const items = Array.from(root.querySelectorAll<HTMLElement>(o.selector))
    const cur = items.findIndex((x) => x === document.activeElement || x.contains(document.activeElement))
    const to = rovingTarget(e.key, cur, items.length, { orientation: o.orientation, wrap: o.wrap ?? false, skip: (i) => items[i]!.matches('[aria-disabled="true"], :disabled') })
    if (to < 0) return
    e.preventDefault(); e.stopPropagation()
    const target = items[to]!
    target.focus()
    o.onMove?.(target, to)
  }, [ref, o.selector, o.orientation, o.wrap, o.onMove])
}
