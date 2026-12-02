import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { ScopedBot, useApp } from '../context'
import { withMotion } from '../lib/motion'
import { insert, leaves, loadFocus, loadLayout, sanitize, saveFocus, saveLayout, saveMinimized, zoneAt, zoneRect, type Rect, type TileNode, type Zone } from '../lib/tiles'
import { Chat } from './Chat'
import { KeepAlive } from './KeepAlive'
import { Tiles } from './Tiles'

const MIME = 'application/x-boathouse-bot'
let restored = false // once per app session: reopen the saved layout

/** The selected Bot's chat, or the split-screen tiles when it is one of them. Also the drop target for sidebar Bots: drop on an edge to tile. */
export function ChatArea() {
  const { selected, agents, select } = useApp()
  const ids = useMemo(() => agents.map((a) => a.id), [agents])
  const [layout, setLayout] = useState<TileNode | null>(() => loadLayout(ids))
  const [drop, setDrop] = useState<{ zone: Zone; rect: Rect; bot: string } | null>(null)
  const dragId = useRef<string | null>(null)
  useEffect(() => setLayout((l) => {
    const s = sanitize(l, ids)
    if (!s) saveMinimized([])
    return JSON.stringify(s) === JSON.stringify(l) ? l : s
  }), [ids])
  const commit = useCallback((l: TileNode | null) => {
    if (!l) saveMinimized([])
    withMotion(() => setLayout(l))
  }, [])
  useEffect(() => saveLayout(layout), [layout])
  // The id is unreadable during dragover, so remember it from the sidebar tile (data-id) when the drag starts.
  useEffect(() => {
    const start = (e: globalThis.DragEvent) => { const el = (e.target as Element | null)?.closest?.('[data-id]'); dragId.current = el?.getAttribute('data-id') ?? null; document.documentElement.classList.add('dnd') }
    const end = () => { dragId.current = null; setDrop(null); document.documentElement.classList.remove('dnd') }
    window.addEventListener('dragstart', start); window.addEventListener('dragend', end)
    return () => { window.removeEventListener('dragstart', start); window.removeEventListener('dragend', end) }
  }, [])

  const tiled = !!layout && !!selected && leaves(layout).includes(selected.id)
  useEffect(() => {
    if (restored) return
    restored = true
    const f = loadFocus()
    if (layout && !tiled) { const l = leaves(layout); select(f && l.includes(f) ? f : l[0]!) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tiled && selected) saveFocus(selected.id) }, [tiled, selected])

  const plan = (e: DragEvent<HTMLDivElement>) => {
    const id = dragId.current
    if (!id || !selected || !e.dataTransfer.types.includes(MIME) || !ids.includes(id)) return null
    const leaf = (e.target as Element).closest?.('[data-bot]') as HTMLElement | null
    const target = leaf?.dataset.bot ?? selected.id
    const r = (leaf ?? e.currentTarget).getBoundingClientRect()
    const rect = { x: r.left, y: r.top, w: r.width, h: r.height }
    const zone = zoneAt(e.clientX, e.clientY, rect)
    const base = tiled ? layout : null
    const next = insert(base, target, id, zone)
    return next === base ? null : { id, next, zone, rect, bot: target }
  }
  const over = (e: DragEvent<HTMLDivElement>) => {
    const p = plan(e)
    if (!p) return setDrop(null)
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const host = e.currentTarget.getBoundingClientRect()
    const z = zoneRect(p.zone, p.rect)
    const rect = { x: z.x - host.left, y: z.y - host.top, w: z.w, h: z.h }
    setDrop((d) => (d && d.bot === p.bot && d.zone === p.zone && d.rect.x === rect.x && d.rect.y === rect.y && d.rect.w === rect.w && d.rect.h === rect.h ? d : { zone: p.zone, rect, bot: p.bot }))
  }
  const dropped = (e: DragEvent<HTMLDivElement>) => {
    const p = plan(e)
    setDrop(null)
    if (!p) return
    e.preventDefault()
    commit(p.next)
    select(p.id)
  }

  if (!selected) return null
  return (
    <div className={`chat-area${drop && !tiled ? ' drop-target' : ''}`} onDragOver={over} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null) }} onDrop={dropped}>
      {tiled ? <Tiles layout={layout!} onLayout={commit} dropBot={drop?.bot} /> : <KeepAlive active={selected.id} render={(id) => { const a = agents.find((x) => x.id === id); return a ? <ScopedBot agent={a}><Chat /></ScopedBot> : null }} />}
      {drop && <div className="tile-drop-preview" data-zone={drop.zone} style={{ left: drop.rect.x, top: drop.rect.y, width: drop.rect.w, height: drop.rect.h }} aria-hidden="true" />}
    </div>
  )
}
