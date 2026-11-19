import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import { BOX_KEY, clampBox, defaultBox, parseBox, resizeBox, type Bounds, type ChatBox, type Edges } from '../lib/dockChat'

const GAP = 12 // px kept free between the floating chat and the Stage's edges
const DOCK = 68 // the dock's width plus a gap: the chat sits to its left (--fd-offset in stage.css)

/** Size and gap of the full-view floating chat inside its offsetParent (the Stage body): clamped to it, remembered in localStorage, resized from `handles`. */
export function useChatBox(win: RefObject<HTMLElement | null>) {
  const [bounds, setBounds] = useState<Bounds | null>(null)
  const [raw, setRaw] = useState<ChatBox | null>(() => { try { return parseBox(localStorage.getItem(BOX_KEY)) } catch { return null } })
  useEffect(() => {
    const p = win.current?.offsetParent
    if (!p) return
    const read = () => setBounds({ w: Math.max(0, p.clientWidth - DOCK - GAP), h: Math.max(0, p.clientHeight - 2 * GAP) })
    const ro = new ResizeObserver(read); ro.observe(p); read()
    return () => ro.disconnect()
  }, [win])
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
  const style: CSSProperties | undefined = box ? { width: box.w, height: box.h, bottom: box.b } : undefined
  return { style, grab }
}

/** The five resize handles (left, top, bottom edges and the two left corners) of the floating chat. */
export function ResizeHandles({ grab }: { grab: (e: Edges) => object }) {
  return <>
    <div className="cr-h cr-l" data-testid="chat-resize-l" {...grab({ l: true })} />
    <div className="cr-h cr-t" {...grab({ t: true })} />
    <div className="cr-h cr-b" {...grab({ b: true })} />
    <div className="cr-h cr-tl" {...grab({ l: true, t: true })} />
    <div className="cr-h cr-bl" {...grab({ l: true, b: true })} />
  </>
}
