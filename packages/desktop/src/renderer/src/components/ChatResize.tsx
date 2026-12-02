import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { BOX_KEY, POS_KEY, SIDE_KEY, clampPos, parsePos, type Pos, windowRect, clampBox, clampSide, parseSide, defaultBox, parseBox, resizeBox, type Bounds, type ChatBox, type Edges } from '../lib/dockChat'

const GAP = 12 // px kept free between the floating chat and the Stage's edges

/** Size and gap of the full-view floating chat inside its offsetParent (the Stage body): clamped to it, remembered in localStorage, resized from `handles`. */
export function useChatBox(win_: RefObject<HTMLElement | null>, layout: number) {
  const win = win_
  const [bounds, setBounds] = useState<Bounds | null>(null)
  const [area, setArea] = useState<Bounds | null>(null) // the whole offsetParent: where a dragged window may go
  const [pos, setPos] = useState<Pos | null>(() => { try { return parsePos(localStorage.getItem(POS_KEY)) } catch { return null } }) // null: docked at the default right-side spot
  const [raw, setRaw] = useState<ChatBox | null>(() => { try { return parseBox(localStorage.getItem(BOX_KEY)) } catch { return null } })
  useEffect(() => {
    const p = win.current?.offsetParent
    if (!p) return
    const read = () => { setArea({ w: p.clientWidth, h: p.clientHeight }); setBounds({ w: Math.max(0, p.clientWidth - 2 * GAP), h: Math.max(0, p.clientHeight - 2 * GAP) }) }
    const ro = new ResizeObserver(read); ro.observe(p); read()
    return () => ro.disconnect()
  }, [win, layout]) // the offsetParent changes when full view starts or the chat docks (the window turns absolute / static): measure the new one, not the old
  const box = bounds ? clampBox(raw ?? defaultBox(bounds), bounds) : null
  const stageH = bounds ? bounds.h + 2 * GAP : null
  const rect = stageH === null ? null : windowRect(stageH)
  const at = box && rect && area && pos ? clampPos(pos, { w: box.w, h: rect.height }, area) : null // a shrunk window pulls it back on screen
  const live = useRef({ box, bounds, area, rect, at }); live.current = { box, bounds, area, rect, at }
  const savePos = (p: Pos) => { try { localStorage.setItem(POS_KEY, JSON.stringify(p)) } catch { /* private mode */ } }
  const save = (b: ChatBox | null) => { try { if (b) localStorage.setItem(BOX_KEY, JSON.stringify(b)); else localStorage.removeItem(BOX_KEY) } catch { /* private mode */ } }
  const grab = (edges: Edges) => ({
    onPointerDown(e: PointerEvent<HTMLElement>) {
      const { box: b0, bounds: bd, area: ar, rect: r0, at: p0 } = live.current
      if (e.button !== 0 || !b0 || !bd) return
      e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId)
      const x = e.clientX, y = e.clientY, el = e.currentTarget
      const move = (m: globalThis.PointerEvent) => {
        const nb = resizeBox(b0, edges, m.clientX - x, m.clientY - y, bd); setRaw(nb)
        if (p0 && ar && r0) setPos(clampPos({ x: p0.x + (b0.w - nb.w), y: p0.y }, { w: nb.w, h: r0.height }, ar)) // dragged windows keep their right edge while the left edge moves
      }
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); save(live.current.box); if (live.current.at) savePos(live.current.at) }
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
    },
    onDoubleClick() { setRaw(null); save(null) }, // back to the default size
  })
  // Dragging the header moves the window anywhere in the Stage body, kept fully inside it; the spot is remembered.
  const drag = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      const { box: b, area: ar, rect: r, at: a } = live.current, win = win_.current
      if (e.button !== 0 || !b || !ar || !r || !win || (e.target as Element).closest('button')) return
      const start = a ?? { x: win.offsetLeft, y: win.offsetTop }
      e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId)
      const x = e.clientX, y = e.clientY, el = e.currentTarget
      const size = { w: b.w, h: r.height }
      let last = start
      const move = (m: globalThis.PointerEvent) => { last = clampPos({ x: start.x + m.clientX - x, y: start.y + m.clientY - y }, size, ar); setPos(last) }
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); savePos(last) }
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
    },
    onDoubleClick(e: MouseEvent<HTMLElement>) { if ((e.target as Element).closest('button')) return; setPos(null); try { localStorage.removeItem(POS_KEY) } catch { /* private mode */ } }, // back to the docked spot
  }
  const style: CSSProperties | undefined = box && rect ? { width: box.w, height: rect.height, ...(at ? { left: at.x, top: at.y, right: 'auto', bottom: 'auto' } : {}) } : undefined
  return { style, grab, drag, moved: !!at }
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
  return { w, grab }
}
