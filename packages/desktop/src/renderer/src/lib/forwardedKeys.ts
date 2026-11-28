import { useEffect } from 'react'

/**
 * The window half of main/web.ts and main/appKeys.ts. A page in a webview, and a sandboxed iframe (canvas, html preview), swallow the keys typed in them, so main sends the app's
 * shortcuts back as `web:key`; replay each as an ordinary keydown and the handlers (KeyNav, Stage, WebTab...) can't tell. Also says when focus is in an iframe, which is when main starts taking them.
 * Once per window (App and the pop-out): a second copy would run every shortcut twice.
 */
export function useForwardedKeys(): void {
  useEffect(() => {
    const d = window.desktop
    const report = () => d.frameFocus?.(document.activeElement instanceof HTMLIFrameElement)
    const off = d.web?.onKey((k) => {
      report() // a frame that went away took the focus with it: the flag must not outlive it
      const at = document.activeElement
      ;(at && at !== document.documentElement ? at : document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k.key, code: k.code, shiftKey: k.shift, metaKey: k.meta, ctrlKey: k.control, altKey: k.alt, bubbles: true, cancelable: true }))
    })
    const evs = ['focus', 'blur', 'focusin'] as const
    for (const e of evs) window.addEventListener(e, report)
    report()
    return () => { off?.(); for (const e of evs) window.removeEventListener(e, report); d.frameFocus?.(false) }
  }, [])
}
