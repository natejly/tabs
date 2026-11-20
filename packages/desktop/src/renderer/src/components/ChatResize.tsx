import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import { BOX_KEY, SIDE_KEY, pillTop, windowRect, clampBox, clampSide, parseSide, defaultBox, parseBox, resizeBox, type Bounds, type ChatBox, type Edges } from '../lib/dockChat'

const GAP = 12 // px kept free between the floating chat and the Stage's edges
const DOCK = 68 // the dock's width plus a gap: the chat sits to its left (--fd-offset in stage.css)

/** Size and gap of the full-view floating chat inside its offsetParent (the Stage body): clamped to it, remembered in localStorage, resized from `handles`. */
export function useChatBox(win: RefObject<HTMLElement | null>, layout: number) {
  const [bounds, setBounds] = useState<Bounds | null>(null)
  const [raw, setRaw] = useState<ChatBox | null>(() => { try { return parseBox(localStorage.getItem(BOX_KEY)) } catch { return null } })
  useEffect(() => {
    const p = win.current?.offsetParent
    if (!p) return
    const read = () => setBounds({ w: Math.max(0, p.clientWidth - DOCK - GAP), h: Math.max(0, p.clientHeight - 2 * GAP) })
    const ro = new ResizeObserver(read); ro.observe(p); read()
    return () => ro.disconnect()
  }, [win, layout]) // the offsetParent changes when full view starts or the chat docks (the window turns absolute / static): measure the new one, not the old
  const box = bounds ? clampBox(raw ?? defaultBox(bounds), bounds) : null
  const live = useRef({ box, bounds }); live.current = { box, bounds }
  const save = (b: ChatBox | null) => { try { if (b) localStorage.setItem(BOX_KEY, JSON.stringify(b)); else localStorage.removeItem(BOX_KEY) } catch { /* private mode */ } }
  const grab = (edges: Edges) => ({
    onPointerDown(e: PointerEvent<HTMLElement>) {
      const { box: b0, bounds: bd } = live.current
      if (e.button !== 0 || !b0 || !bd) return
      e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId)
      const x = e.clientX, y = e.clientY, el = e.currentTarget
      const move = (m: globalThis.PointerEvent) => setRaw(resizeBox(b0, edges, m.clientX - x, m.clientY - y, bd))
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); save(live.current.box) }
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
    },
    onDoubleClick() { setRaw(null); save(null) }, // back to the default size
  })
  const stageH = bounds ? bounds.h + 2 * GAP : null
  const rect = stageH === null ? null : windowRect(stageH) // anchored at the Stage's right and bottom: only the width is the user's; the tab sits at the window's vertical middle
  const style: CSSProperties | undefined = box && rect ? { width: box.w, height: rect.height } : undefined
  const pill: CSSProperties | undefined = rect ? { top: pillTop(rect), translate: 'none' } : undefined
  return { style, pill, grab }
}

/** Width of the expanded sidebar (the Stage body is `body` wide): remembered, resized from its left edge. */
export function useSideWidth(body: number) {
  const [raw, setRaw] = useState<number | null>(() => { try { return parseSide(localStorage.getItem(SIDE_KEY)) } catch { return null } })
  const w = clampSide(raw, body)
  const live = useRef({ w, body }); live.current = { w, body }
  const grab = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0) return
      e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId)
      const x = e.clientX, w0 = live.current.w, el = e.currentTarget
      const move = (m: globalThis.PointerEvent) => setRaw(clampSide(w0 - (m.clientX - x), live.current.body))
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); try { localStorage.setItem(SIDE_KEY, String(live.current.w)) } catch { /* private mode */ } }
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
    },
    onDoubleClick() { setRaw(null); try { localStorage.removeItem(SIDE_KEY) } catch { /* private mode */ } },
  }
  return { w, grab, raw, set: setRaw }
}
