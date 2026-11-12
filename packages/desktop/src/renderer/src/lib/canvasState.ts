import { useEffect, type RefObject } from 'react'
import { api } from '../api'
import { currentCanvasTheme } from './canvasTheme'
import { parsePointMsg, type PointMsg } from './canvasPoint'

export type CanvasMsg = { t: 'canvas-ready' } | { t: 'canvas-set'; key: string; value: unknown } | { t: 'canvas-height'; h: number } | { t: 'canvas-scroll'; y: number } | { t: 'canvas-scroll-to'; y: number } | PointMsg
/** Validates a postMessage from a canvas frame; anything else is dropped. */
export function parseCanvasMsg(d: unknown): CanvasMsg | null {
  if (!d || typeof d !== 'object') return null
  const m = d as Record<string, unknown>
  if (m.t === 'canvas-ready') return { t: 'canvas-ready' }
  if (m.t === 'canvas-set' && typeof m.key === 'string' && m.key.length > 0 && m.key.length <= 200 && 'value' in m) return { t: 'canvas-set', key: m.key, value: m.value }
  if (m.t === 'canvas-height' && typeof m.h === 'number' && Number.isFinite(m.h)) return { t: 'canvas-height', h: Math.min(Math.max(m.h, 0), 10_000) }
  if ((m.t === 'canvas-scroll' || m.t === 'canvas-scroll-to') && typeof m.y === 'number' && Number.isFinite(m.y)) return { t: m.t, y: Math.min(Math.max(m.y, 0), 1e7) }
  return parsePointMsg(m)
}

/** Host side of canvas persistence: answers the frame's ready with the saved state, debounces its changes into a PUT. Per frame; two views of one canvas don't sync live. */
export function useCanvasHost(frame: RefObject<HTMLIFrameElement | null>, canvasId: string, enabled = true): void {
  // Theme goes to every frame (raw html too), on load, kit ready, and app theme change.
  useEffect(() => {
    const el = frame.current
    const send = () => { try { frame.current?.contentWindow?.postMessage({ t: 'canvas-theme', ...currentCanvasTheme() }, '*') } catch { /* frame gone */ } }
    const mo = new MutationObserver(send)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme-id', 'style'] })
    const onMsg = (e: MessageEvent) => { if (e.source === frame.current?.contentWindow && (e.data as { t?: string } | null)?.t === 'canvas-ready') send() }
    el?.addEventListener('load', send)
    window.addEventListener('message', onMsg)
    return () => { mo.disconnect(); el?.removeEventListener('load', send); window.removeEventListener('message', onMsg) }
  }, [frame])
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
}
