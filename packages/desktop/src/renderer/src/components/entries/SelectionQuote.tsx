import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { emit, reportChatError } from '../../lib/bus'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'
import './selection-quote.css'

const EDGE = 12, GAP = 8
type Sel = { text: string; rect: DOMRect }

/** The bar over selected words in the transcript. Every action but Copy puts them, quoted, in the message box; nothing is sent. */
export function SelectionQuote({ agentId, root }: { agentId: string; root: RefObject<HTMLElement> }) {
  const [sel, setSel] = useState<Sel | null>(null)
  const [copied, setCopied] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const open = useRef(false)
  open.current = !!sel
  useEffect(() => {
    let down = false
    const hide = () => { if (open.current) setSel(null) }
    const read = () => {
      const el = root.current, s = window.getSelection()
      const text = s?.toString().trim()
      if (!el || !s || !text || s.rangeCount === 0 || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return hide()
      const rect = s.getRangeAt(0).getBoundingClientRect(), view = el.getBoundingClientRect()
      if ((!rect.width && !rect.height) || rect.bottom < view.top || rect.top > view.bottom) return hide()
      setCopied(false)
      setSel({ text, rect })
    }
    const change = () => { if (!down) read() } // not while the pointer is still dragging the selection
    const press = (e: Event) => { if (bar.current?.contains(e.target as Node)) return; down = true; hide() }
    const release = () => { if (!down) return; down = false; setTimeout(read, 0) }
    const key = (e: KeyboardEvent) => { if (e.key !== 'Escape' || !open.current) return; e.preventDefault(); e.stopPropagation(); hide() } // Esc closes the bar, not the run
    const follow = () => { if (open.current) read() } // the chat moved by itself (a reply streaming in)
    const on = [['selectionchange', change], ['pointerdown', press], ['pointerup', release], ['pointercancel', release], ['keydown', key], ['wheel', hide], ['touchmove', hide], ['scroll', follow]] as [string, EventListener][]
    for (const [n, f] of on) window.addEventListener(n, f, true)
    window.addEventListener('resize', hide)
    return () => { for (const [n, f] of on) window.removeEventListener(n, f, true); window.removeEventListener('resize', hide) }
  }, [root])
  // Above the words, below them when there is no room, never nearer than 12px to the window's edge.
  useLayoutEffect(() => {
    const b = bar.current
    if (!b || !sel) return
    const r = sel.rect, w = b.offsetWidth, h = b.offsetHeight
    const above = r.top - h - GAP
    b.style.left = `${Math.max(EDGE, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - EDGE))}px`
    b.style.top = `${Math.max(EDGE, Math.min(above >= EDGE ? above : r.bottom + GAP, window.innerHeight - h - EDGE))}px`
  }, [sel, copied])
  if (!sel) return null
  const done = () => { window.getSelection()?.removeAllRanges(); setSel(null) }
  const quote = (ask?: string) => { emit('quote-text', { agentId, text: sel.text, ask }); done() }
  const copy = () => { void navigator.clipboard.writeText(sel.text).then(() => setCopied(true)).catch((e) => reportChatError(agentId, e)) }
  // Portaled: a fixed bar inside the scrolling transcript sits under that scroller, so a click never lands.
  return createPortal(
    <div ref={bar} className="selection-quote" role="toolbar" aria-label={t('Selection')} onMouseDown={(e) => e.preventDefault()}>
      <Button variant="ghost" size="sm" onClick={() => quote()}>{t('Quote')}</Button>
      <Button variant="ghost" size="sm" onClick={() => quote(t('Explain this.'))}>{t('Explain')}</Button>
      <Button variant="ghost" size="sm" onClick={() => quote(t('Make this shorter.'))}>{t('Shorten')}</Button>
      <Button variant="ghost" size="sm" onClick={() => quote(t('Rewrite this.'))}>{t('Rewrite')}</Button>
      <Button variant="ghost" size="sm" onClick={copy}>{copied ? t('Copied') : t('Copy')}</Button>
    </div>,
    document.body,
  )
}
