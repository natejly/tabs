import { useEffect, useRef, useState } from 'react'

/** Chrome's status bubble timing: a link shows after 80 ms, and goes 250 ms after the pointer leaves it. */
export const SHOW_MS = 80, HIDE_MS = 250

/** The text Chrome shows for a hovered link: the address without a trailing slash on a bare origin. */
export const linkText = (url: string): string => url.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)\/$/i, '$1')

/** Follows a webview's `update-target-url` value (empty when no link is hovered) into the text to show, with Chrome's delays. */
export function useLinkBubble(target: string): string {
  const [text, setText] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setText(target ? linkText(target) : ''), target ? SHOW_MS : HIDE_MS)
    return () => clearTimeout(timer.current)
  }, [target])
  return text
}
