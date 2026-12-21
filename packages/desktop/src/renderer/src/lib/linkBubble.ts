import { useCallback, useEffect, useRef, useState } from 'react'

/** Chrome's status bubble timing: a link shows after 80 ms, and goes 250 ms after the pointer leaves it. */
export const SHOW_MS = 80, HIDE_MS = 250, EXPAND_MS = 1600, TOAST_MS = 3000

/** The text Chrome shows for a hovered link: the address without a trailing slash on a bare origin. */
export const linkText = (url: string): string => url.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)\/$/i, '$1')

/** Follows a webview's `update-target-url` value (empty when no link is hovered) into the text to show, with Chrome's delays. `wide` turns on after 1.6 s on the same link: the bubble then grows to show a long address in full. */
export function useLinkBubble(target: string): { text: string; wide: boolean } {
  const [text, setText] = useState('')
  const [wide, setWide] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => {
    setWide(false)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setText(target ? linkText(target) : ''), target ? SHOW_MS : HIDE_MS)
    const grow = target ? setTimeout(() => setWide(true), EXPAND_MS) : undefined
    return () => { clearTimeout(timer.current); clearTimeout(grow) }
  }, [target])
  return { text, wide }
}

/** Chrome's inverse pill under the toolbar for a web tab's own messages ("Link copied"): one at a time, gone after 3 s. Pass undo-bearing toasts to `fallback` (the app toast), which has the button for it. */
export function useWebToast(fallback: (msg: string, opts?: { ms?: number; undo?: { label: string; run(): void } }) => void) {
  const [msg, setMsg] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const show = useCallback((m: string, opts?: { ms?: number; undo?: { label: string; run(): void } }) => {
    if (opts?.undo) return fallback(m, opts)
    clearTimeout(timer.current)
    setMsg(m)
    timer.current = setTimeout(() => setMsg(''), opts?.ms ?? TOAST_MS)
  }, [fallback])
  useEffect(() => () => clearTimeout(timer.current), [])
  return [msg, show] as const
}
