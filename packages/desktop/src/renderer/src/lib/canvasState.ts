import { useEffect, useRef, useState, type RefObject } from 'react'
import { api } from '../api'
import { useAppOptional } from '../context'
import { draftFromPage } from './canvasCompose'
import { currentCanvasTheme } from './canvasTheme'
import { parsePointMsg, type PointMsg } from './canvasPoint'

export type CanvasMsg = { t: 'canvas-ready' } | { t: 'canvas-set'; key: string; value: unknown } | { t: 'canvas-height'; h: number } | { t: 'canvas-scroll'; y: number } | { t: 'canvas-scroll-to'; y: number } | { t: 'canvas-start' } | { t: 'canvas-error'; message: string } | { t: 'canvas-draft'; text: string } | PointMsg
/** Validates a postMessage from a canvas frame; anything else is dropped. */
export function parseCanvasMsg(d: unknown): CanvasMsg | null {
  if (!d || typeof d !== 'object') return null
  const m = d as Record<string, unknown>
  if (m.t === 'canvas-ready' || m.t === 'canvas-start') return { t: m.t }
  if (m.t === 'canvas-error') return typeof m.message === 'string' && m.message.trim() && m.message.length <= 2000 ? { t: 'canvas-error', message: m.message } : null
  if (m.t === 'canvas-draft') return typeof m.text === 'string' && m.text.trim() && m.text.length <= 2000 ? { t: 'canvas-draft', text: m.text } : null
  if (m.t === 'canvas-set' && typeof m.key === 'string' && m.key.length > 0 && m.key.length <= 200 && 'value' in m) return { t: 'canvas-set', key: m.key, value: m.value }
  if (m.t === 'canvas-height' && typeof m.h === 'number' && Number.isFinite(m.h)) return { t: 'canvas-height', h: Math.min(Math.max(m.h, 0), 10_000) }
  if ((m.t === 'canvas-scroll' || m.t === 'canvas-scroll-to') && typeof m.y === 'number' && Number.isFinite(m.y)) return { t: m.t, y: Math.min(Math.max(m.y, 0), 1e7) }
  return parsePointMsg(m)
}

/** Host side of canvas persistence: answers the frame's ready with the saved state, debounces its changes into a PUT. Per frame; two views of one canvas don't sync live.
 *  Returns the first error the page on screen reported ('' while it is fine), and takes its draft(text) after a click inside it. */
export function useCanvasHost(frame: RefObject<HTMLIFrameElement | null>, canvasId: string, enabled = true, inplace = false): { error: string } {
  const ctx = useAppOptional(), app = useRef(ctx)
  app.current = ctx
  const [error, setError] = useState('')
  useEffect(() => {
    setError('')
    if (!enabled) return
    let last = 0
    const on = (e: MessageEvent) => {
      const el = frame.current
      if (!el?.contentWindow || e.source !== el.contentWindow) return
      const m = parseCanvasMsg(e.data)
      if (m?.t === 'canvas-start') setError('')
      else if (m?.t === 'canvas-error') setError((cur) => cur || m.message)
      // All checked now, while the click is fresh. The click has to be in this frame: our own userActivation is also set by any click or Enter elsewhere in the app, and a page can take the focus by itself.
      else if (m?.t === 'canvas-draft' && document.activeElement === el && (e as MessageEvent & { userActivation?: UserActivation | null }).userActivation?.isActive && Date.now() - last > 1000) { last = Date.now(); void draftFromPage(app.current, canvasId, m.text) }
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [frame, canvasId, enabled])
  // Theme goes to every frame (raw html too), on load, kit ready, and app theme change.
  useEffect(() => {
    const el = frame.current
    const send = () => { try { frame.current?.contentWindow?.postMessage({ t: 'canvas-theme', ...currentCanvasTheme(), ...(inplace ? { inplace: true } : {}) }, '*') } catch { /* frame gone */ } }
    const mo = new MutationObserver(send)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme-id', 'style'] })
    const onMsg = (e: MessageEvent) => { if (e.source === frame.current?.contentWindow && (e.data as { t?: string } | null)?.t === 'canvas-ready') send() }
    el?.addEventListener('load', send)
    window.addEventListener('message', onMsg)
    return () => { mo.disconnect(); el?.removeEventListener('load', send); window.removeEventListener('message', onMsg) }
  }, [frame, inplace])
  useEffect(() => {
    if (!enabled) return
    let state: Record<string, unknown> = {}
    let loaded: Promise<void> | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => { if (timer) { clearTimeout(timer); timer = undefined; void api.putCanvasState(canvasId, state).catch(() => {}) } }
    const on = (e: MessageEvent) => {
      const w = frame.current?.contentWindow
      if (!w || e.source !== w) return
      const m = parseCanvasMsg(e.data)
      if (!m) return
      if (m.t === 'canvas-ready') {
        loaded = api.canvasState(canvasId).then((r) => { state = r.state }, () => {}).then(() => { w.postMessage({ t: 'canvas-state', state }, '*') })
      } else if (m.t === 'canvas-set') void (loaded ?? Promise.resolve()).then(() => { state = { ...state, [m.key]: m.value }; clearTimeout(timer); timer = setTimeout(flush, 500) })
    }
    window.addEventListener('message', on)
    return () => { window.removeEventListener('message', on); flush() }
  }, [frame, canvasId, enabled])
  return { error }
}
