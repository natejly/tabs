import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { sileo, Toaster, type SileoOptions } from 'sileo'
import { toastParts } from './toastText'

// The app's one toast system. sileo keeps its own store, so notifyError works before the Toaster mounts.
const ID_CLASS = 'bh-toast-'
let seq = 0
// `id` works at runtime (createToast reads it) but is missing from sileo's SileoOptions type.
const put = (kind: 'info' | 'success' | 'error', o: SileoOptions & { id: string }) => sileo[kind](o)
let alertSink: ((t: string) => void) | null = null

/** Unique ids stack toasts; sileo's default id would replace the previous one. */
export function showToast(msg: string, opts?: { ms?: number; undo?: { label: string; run(): void } }) {
  const id = `t${++seq}`
  const { title, description } = toastParts(msg, opts?.undo ? 'done' : 'info')
  put(opts?.undo ? 'success' : 'info', {
    id, title, description, duration: opts?.ms ?? 4000, styles: { title: ID_CLASS + encodeURIComponent(id) },
    button: opts?.undo && { title: opts.undo.label, onClick: () => { sileo.dismiss(id); opts.undo!.run() } },
  })
}

/** Errors stay until dismissed (no timer) so a failure is never missed. A repeat of a showing error reuses its toast instead of piling up;
 *  a fresh id otherwise, because sileo's exit timer removes by id and would eat a same-id toast raised right after a dismiss. */
export function showError(text: string) {
  const key = text.slice(0, 80)
  const showing = live().map(idOf).find((i) => i?.startsWith('e') && i.slice(i.indexOf(':') + 1) === key)
  const id = showing || `e${++seq}:${key}`
  const { title, description } = toastParts(text, 'error')
  put('error', { id, title, description, duration: null, styles: { title: ID_CLASS + encodeURIComponent(id) } })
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
      if (t && !(e.target as Element).closest('[data-sileo-button]')) { const id = idOf(t); if (id) sileo.dismiss(id) }
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = live().reverse().find((x) => x.getAttribute('data-state') === 'error')
      const id = t && idOf(t)
      if (id) sileo.dismiss(id)
    }
    document.addEventListener('click', click); document.addEventListener('keydown', key)
    return () => { alertSink = null; document.removeEventListener('click', click); document.removeEventListener('keydown', key) }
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
