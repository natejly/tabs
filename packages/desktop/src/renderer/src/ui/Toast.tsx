/*
 * Ported from Astryx (MIT, Copyright (c) 2026 Meta Platforms, Inc.), commit 484f7afb:
 *   packages/core/src/Toast/Toast.tsx, ToastViewport.tsx, useToast.tsx   errors are assertive (role=alert), the rest polite (role=status), aria-atomic, a labelled region,
 *   auto-dismiss timer pauses while hovered or focused, a cap on how many show at once
 * Changes: React 18, no gesture dismissal, top-layer popover or media modes; announcements go into two always-mounted live containers (polite and assertive) so a screen reader
 * hears each toast the moment it is added; the store is a plain module so `toast()` works outside React. See THIRD_PARTY_NOTICES.md.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'
import { cx } from './util'

export type ToastKind = 'info' | 'success' | 'error'
export type ToastItem = { id: number; text: string; kind: ToastKind; action?: { label: string; onClick: () => void }; /** ms until it closes by itself; 0 stays until dismissed. */ duration: number }
export type ToastOptions = { kind?: ToastKind; action?: { label: string; onClick: () => void }; duration?: number }

/**
 * At most this many toasts show; a newer one pushes the oldest out.
 * @example
 * MAX_TOASTS // 3
 */
export const MAX_TOASTS = 3
/** Default auto-close: 5 s for info and success; errors stay until dismissed. */
export const defaultDuration = (kind: ToastKind) => (kind === 'error' ? 0 : 5000)

/**
 * The toast list as a tiny store: `add` returns the id, newest first, capped at MAX_TOASTS. Pure so it is testable without a DOM.
 * @example
 * const s = createToastStore(); const id = s.add('Saved'); s.dismiss(id)
 */
export function createToastStore() {
  let items: ToastItem[] = []
  let next = 1
  const subs = new Set<() => void>()
  const emit = () => subs.forEach((f) => f())
  return {
    get: () => items,
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f) } },
    add(text: string, o: ToastOptions = {}): number {
      const kind = o.kind ?? 'info'
      const id = next++
      items = [{ id, text, kind, action: o.action, duration: o.duration ?? defaultDuration(kind) }, ...items].slice(0, MAX_TOASTS)
      emit(); return id
    },
    dismiss(id: number) { if (items.some((t) => t.id === id)) { items = items.filter((t) => t.id !== id); emit() } },
  }
}
const store = createToastStore()

/**
 * Show a toast and return its id. Info and success close after 5 s; an error stays until dismissed and should carry a Retry action. Needs `<ToastHost />` mounted once.
 * @example
 * toast('Chat archived', { action: { label: 'Undo', onClick: restore } })
 */
export const toast = (text: string, o?: ToastOptions) => store.add(text, o)
/**
 * Close one toast by the id `toast()` returned.
 * @example
 * dismissToast(id)
 */
export const dismissToast = (id: number) => store.dismiss(id)

function ToastCard({ t }: { t: ToastItem }) {
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (!t.duration || paused) return
    const h = setTimeout(() => store.dismiss(t.id), t.duration)
    return () => clearTimeout(h)
  }, [t.id, t.duration, paused])
  return (
    <div className={cx('ui-toast', t.kind)} onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)} onFocusCapture={() => setPaused(true)} onBlurCapture={() => setPaused(false)}>
      {t.kind !== 'info' && <span className="ui-toast-dot" aria-hidden="true" />}
      <span className="ui-toast-text">{t.text}</span>
      {t.action && <Button variant="ghost" onClick={() => { t.action!.onClick(); store.dismiss(t.id) }}>{t.action.label}</Button>}
      {t.kind === 'error' && <Button variant="ghost" icon="x" aria-label="Dismiss" onClick={() => store.dismiss(t.id)} />}
    </div>
  )
}

/**
 * Renders the toast stack bottom-left, newest on top, up to 3. Two live regions stay mounted (polite for info and success, assertive for errors) so each toast is announced as it appears.
 * Mounted once at the app root.
 * @example
 * <ToastHost />
 */
export function ToastHost() {
  const items = useSyncExternalStore(store.subscribe, store.get)
  const polite = items.filter((t) => t.kind !== 'error'), assertive = items.filter((t) => t.kind === 'error')
  return createPortal(
    <div className="ui-toasts" data-ui-live role="region" aria-label="Notifications">
      <div role="alert" aria-live="assertive" aria-atomic="true">{assertive.map((t) => <ToastCard key={t.id} t={t} />)}</div>
      <div role="status" aria-live="polite" aria-atomic="false">{polite.map((t) => <ToastCard key={t.id} t={t} />)}</div>
    </div>, document.body)
}
