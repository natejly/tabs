import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { hasOpenLayer } from '../ui/hooks'
import { sileo, Toaster, type SileoOptions } from 'sileo'
import { createToastDedupe } from './toastDedupe'
import { bodyClickDismisses, toastParts } from './toastText'
import { t } from '../../../shared/i18n'
import { Button } from '../ui'

// The app's one toast system. sileo keeps its own store, so notifyError works before the Toaster mounts.
const ID_CLASS = 'bh-toast-'
let seq = 0
// `id` works at runtime (createToast reads it) but is missing from sileo's SileoOptions type.
const put = (kind: 'info' | 'success' | 'error', o: SileoOptions & { id: string }) => { clearComposers(); sileo[kind](o) }
/** Every toast goes through showToast or showError, and both ask this first (lib/toastDedupe.ts): the same event twice shows once, whichever source repeats it. */
const dedupe = createToastDedupe()
/** Takes a toast down and lets the same event show again later. An error's id is `e<n>:<key>`, remembered by `err:<key>`. */
function take(id: string) { dedupe.forget(id); if (/^e\d+:/.test(id)) dedupe.forget(`err:${id.slice(id.indexOf(':') + 1)}`); sileo.dismiss(id) }

/** Any composer (chat or coding) marks itself `data-toast-clear`, and a card waiting for an answer counts too (its buttons): the toast stack sits above whichever is on screen at the bottom right, never over Send, mic, Stop or Approve. */
const CLEAR = '[data-toast-clear], .approval.pending'
function clearComposers() {
  try {
    const edge = window.innerWidth - 460 // the toast column's left edge
    let top = window.innerHeight
    for (const el of document.querySelectorAll<HTMLElement>(CLEAR)) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0 && r.right > edge && r.bottom > window.innerHeight - 400) top = Math.min(top, r.top)
    }
    const lift = window.innerHeight - top
    document.documentElement.style.setProperty('--toast-lift', lift > 0 ? `${lift + 12}px` : '0px')
  } catch { /* no layout (tests) */ }
}
/** The card body: the text (clamped to 3 lines in CSS) and, when the toast has an action or stays until dismissed, a Dismiss pill beside the action. */
function body(id: string, text: string | undefined, dismiss: boolean, extras?: { label: string; run(): void }[]): ReactNode {
  if (!text && !dismiss) return undefined
  return <>
    {text && <span className="bh-toast-body">{text}</span>}
    {/* pointerdown must not reach sileo's swipe handler: its pointer capture would turn this click into a click on the toast */}
    {extras?.map((x) => <Button key={x.label} variant="ghost" className="bh-toast-dismiss" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); take(id); x.run() }}>{x.label}</Button>)}
    {dismiss && <Button variant="ghost" className="bh-toast-dismiss" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); take(id) }}>{t('Dismiss')}</Button>}
  </>
}
// sileo only auto-expands a description when the toast has a duration, and collapses it at duration - 2 s. So the description gets expand 150 ms and collapse at the end,
// and an error gets a ~24-day duration (a setTimeout's ceiling) instead of null: with null a long error would stay a bare "Failed" until hovered.
const FOREVER = 2_147_000_000
let alertSink: ((t: string) => void) | null = null

/** Unique ids stack toasts; sileo's default id would replace the previous one. */
export function showToast(msg: string, opts?: { /** A stable id: showing it again replaces that toast in place instead of stacking another. */ id?: string; ms?: number; undo?: { label: string; run(): void }; /** A plain button (Open), unlike `undo` it does not make the toast read as done. */ action?: { label: string; run(): void }; /** More plain buttons beside the action (Copy path, Attach to chat). */ extras?: { label: string; run(): void }[];  parts?: { title: string; description?: string } }) {
  const id = opts?.id ?? `t${++seq}`
  const { title, description } = opts?.parts ?? toastParts(msg, opts?.undo ? 'done' : 'info')
  if (!dedupe.admit({ ...(opts?.id ? { id: opts.id } : {}), words: `${title}\n${description ?? ''}`, plain: !opts?.undo && !opts?.action })) return
  const ms = opts?.ms ?? (description ? 8000 : 4000) // a long message needs reading time
  put(opts?.undo ? 'success' : 'info', {
    id, title, description: body(id, description, !!(opts?.undo ?? opts?.action), opts?.extras), duration: ms, autopilot: { expand: 150, collapse: ms }, styles: { title: ID_CLASS + encodeURIComponent(id) },
    button: (opts?.undo ?? opts?.action) && { title: (opts.undo ?? opts.action)!.label, onClick: () => { take(id); (opts.undo ?? opts.action)!.run() } },
  })
}

/** Take a toast down by the id it was shown with (a no-op when it is already gone). */
export const dismissToast = (id: string) => take(id)

/** Errors stay until dismissed so a failure is never missed. A repeat of a showing error reuses its toast instead of piling up;
 *  a fresh id otherwise, because sileo's exit timer removes by id and would eat a same-id toast raised right after a dismiss. */
export function showError(text: string, opts?: { /** A one-click fix (Try again, Open settings); the error stays until dismissed either way. */ action?: { label: string; run(): void }; /** Stable key: the same key reuses its toast. Default: the text. */ key?: string }) {
  const key = (opts?.key ?? text).slice(0, 80)
  const showing = live().map(idOf).find((i) => i?.startsWith('e') && i.slice(i.indexOf(':') + 1) === key)
  const id = showing || `e${++seq}:${key}`
  const { title, description } = toastParts(text, 'error')
  if (!dedupe.admit({ id: `err:${key}`, words: `${title}\n${description ?? ''}`, plain: false }) && showing) return // the same error, still up: no second pop, no second announcement
  put('error', { id, title, description: body(id, description, true), duration: FOREVER, autopilot: { expand: 150, collapse: FOREVER }, styles: { title: ID_CLASS + encodeURIComponent(id) },
    button: opts?.action && { title: opts.action.label, onClick: () => { take(id); opts.action!.run() } } })
  alertSink?.(text)
}

const idOf = (el: Element) => {
  const c = [...(el.querySelector('[data-sileo-title]')?.classList ?? [])].find((x) => x.startsWith(ID_CLASS))
  return c && decodeURIComponent(c.slice(ID_CLASS.length))
}
const live = () => [...document.querySelectorAll('[data-sileo-toast]:not([data-exiting="true"])')]

export function ToastLayer() {
  const [alert, setAlert] = useState('')
  useEffect(() => {
    alertSink = (t) => { setAlert(''); queueMicrotask(() => setAlert(t)) } // clear first so an identical repeat is announced again
    // sileo only dismisses by swipe: a click (or Enter on the focused toast) dismisses, Escape closes the newest error.
    const click = (e: MouseEvent) => {
      const t = (e.target as Element).closest('[data-sileo-toast]')
      if (t && !(e.target as Element).closest('[data-sileo-button]') && bodyClickDismisses(!!t.querySelector('[data-sileo-button]'))) { const id = idOf(t); if (id) take(id) }
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || hasOpenLayer()) return // dialogs, menus and popovers own Escape
      if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return // so does a text field
      const t = live().reverse().find((x) => x.getAttribute('data-state') === 'error')
      const id = t && idOf(t)
      if (id) take(id)
    }
    document.addEventListener('click', click); document.addEventListener('keydown', key)
    const follow = setInterval(() => { if (live().length) clearComposers() }, 300) // the composer in front can change (a tab opens, a draft grows) while a toast is up
    return () => { alertSink = null; clearInterval(follow); document.removeEventListener('click', click); document.removeEventListener('keydown', key) }
  }, [])
  // No `theme` prop: it stamps data-theme on the viewport, which re-scopes our colour tokens to the OS scheme instead of the app's.
  // In <body> and data-ui-live: a modal makes the app root inert, which would silence the alert and block the toasts.
  return createPortal(
    <div data-ui-live>
      <Toaster position="bottom-right" />
      <div className="sr-only" role="alert">{alert}</div>
    </div>,
    document.body,
  )
}
