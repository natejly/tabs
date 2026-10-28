import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Agent } from '@boathouse/protocol'
import { ScopedBot, useApp } from '../context'
import { paneSwitchOk } from '../lib/keynav'
import { withMotion } from '../lib/motion'
import { TileCtx } from '../lib/tileContext'
import { gridOf, leaves, loadMinimized, neighbor, openIds, remove, saveMinimized, type TileNode, type Zone } from '../lib/tiles'
import { Chat } from './Chat'
import { Icon } from './icons'
import { TileClose } from './TileClose'
import { Tip } from '../ui'

/**
 * Split-screen chats. Shortcuts (Mod = ⌘ on Mac, Ctrl elsewhere), active only while tiles show:
 *   Mod+Alt+Arrow  focus the neighbouring tile
 *   Mod+Left/Right focus the tile to the left/right (not while typing text; see paneSwitchOk)
 *   Mod+Alt+1..9   focus tile n (reading order of the open grid)
 *   Mod+Alt+X      close the focused tile (Mod+Alt+W is "close all windows" on macOS)
 *   Esc            leave split screen (ignored when a dialog or menu already handled it)
 * Focusing a tile selects its Bot and focuses its composer.
 */
const ARROWS: Record<string, Zone> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' }
const MAC = /Mac/.test(navigator.platform)
const vt = (id: string) => `tile-${id.replace(/[^A-Za-z0-9_-]/g, '') || 'x'}`

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [s, setS] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setS({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, s] as const
}

const Leaf = memo(function Leaf({ agent, focused, drop, rect, select, close, popOut, minimize }: {
  agent: Agent; focused: boolean; drop: boolean; rect?: { x: number; y: number; w: number; h: number }
  select(id: string): void; close(bot: string): void; popOut(bot: string): void; minimize(bot: string): void
}) {
  const info = useMemo(() => ({ focused, close: () => close(agent.id), minimize: () => minimize(agent.id), popOut: () => popOut(agent.id) }), [focused, close, minimize, popOut, agent.id])
  const focus = () => { if (!focused) select(agent.id) }
  const place = rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : undefined
  return (
    <div className={`tile${focused ? ' focused' : ''}${drop ? ' drop-target' : ''}${rect ? '' : ' pending'}`} data-bot={agent.id} role="group" aria-label={`${agent.name} tile`}
      ref={(el) => { if (el) el.style.setProperty('view-transition-name', vt(agent.id)) }}
      style={place} onPointerDownCapture={focus} onFocusCapture={focus}>
      <ScopedBot agent={agent}><TileCtx.Provider value={info}><Chat /></TileCtx.Provider></ScopedBot>
    </div>
  )
})

export function Tiles({ layout, onLayout, dropBot }: { layout: TileNode; onLayout(l: TileNode | null): void; dropBot?: string | null }) {
  const { agents, selectedId, select } = useApp()
  const [stage, { w, h }] = useSize<HTMLDivElement>()
  const [min, setMin] = useState<string[]>(loadMinimized)
  const focus = selectedId ?? ''
  const ids = leaves(layout)
  const open = openIds(ids, min)
  const grid = w > 0 && h > 0 ? gridOf(open, w, h) : null

  const L = useRef(layout); L.current = layout
  const F = useRef(focus); F.current = focus
  const M = useRef(min); M.current = min
  const openRef = useRef(open); openRef.current = open

  useEffect(() => {
    const next = min.filter((id) => ids.includes(id))
    if (next.length !== min.length) setMin(next)
    else saveMinimized(next)
  }, [min, ids.join()])

  const close = useCallback((bot: string) => {
    const rest = leaves(L.current).filter((x) => x !== bot)
    if (rest.length >= 2 && M.current.includes(bot)) setMin((m) => m.filter((id) => id !== bot))
    onLayout(remove(L.current, bot))
    if (F.current === bot && rest[0]) select(rest[0])
  }, [onLayout, select])
  const popOut = useCallback((bot: string) => { onLayout(remove(L.current, bot)); select(bot) }, [onLayout, select])
  const exit = useCallback(() => onLayout(null), [onLayout])
  const minimize = useCallback((bot: string) => {
    const nextOpen = openIds(leaves(L.current), [...M.current, bot])
    withMotion(() => setMin((m) => (m.includes(bot) ? m : [...m, bot])))
    if (F.current === bot && nextOpen[0]) select(nextOpen[0])
  }, [select])
  const restore = useCallback((bot: string) => {
    withMotion(() => setMin((m) => m.filter((id) => id !== bot)))
    select(bot)
  }, [select])

  useEffect(() => {
    const go = (id: string | null | undefined) => {
      if (!id) return
      select(id)
      setTimeout(() => stage.current?.querySelector<HTMLTextAreaElement>(`[data-bot="${CSS.escape(id)}"] textarea`)?.focus(), 0)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
        const t = e.target as HTMLElement | null
        if (t?.closest?.('[role="dialog"], [role="menu"], .palette')) return
        e.preventDefault()
        exit()
        return
      }
      if (!(MAC ? e.metaKey : e.ctrlKey) || e.shiftKey) return
      if (!e.altKey) {
        if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.defaultPrevented || !grid || !paneSwitchOk(e.target)) return
        const to = neighbor(grid.rects, focus, e.key === 'ArrowLeft' ? 'left' : 'right')
        if (!to) return
        go(to)
        e.preventDefault()
        return
      }
      const dir = ARROWS[e.code]
      const n = /^Digit([1-9])$/.exec(e.code)
      const shown = openRef.current
      if (dir) go(grid ? neighbor(grid.rects, focus, dir) : shown[shown.indexOf(focus) + (dir === 'left' || dir === 'top' ? -1 : 1)])
      else if (n) go(shown[Number(n[1]) - 1])
      else if (e.code === 'KeyX') { if (shown.includes(focus)) close(focus) }
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [grid, focus, select, close, exit, stage])

  const chips = ids.filter((id) => min.includes(id))
  return (
    <div className="tiles">
      <div className="tile-toolbar">
        <button type="button" className="btn ghost sm" onClick={exit}>Exit split screen</button>
      </div>
      <div ref={stage} className="tile-stage" data-cols={grid?.cols ?? 0} data-rows={grid?.rows ?? 0} data-scroll={grid?.scroll ? '1' : '0'} data-shape={grid ? `${grid.cols}x${grid.rows}` : ''}>
        <div className="tile-canvas" style={grid ? { width: grid.contentW, height: grid.contentH } : undefined}>
          {open.map((id) => {
            const agent = agents.find((a) => a.id === id)
            return agent ? <Leaf key={id} agent={agent} focused={focus === id} drop={dropBot === id} rect={grid?.rects[id]} select={select} close={close} popOut={popOut} minimize={minimize} /> : null
          })}
        </div>
      </div>
      {chips.length > 0 && (
        <div className="tile-dock" role="list" aria-label="Minimized chats">
          {chips.map((id) => {
            const name = agents.find((a) => a.id === id)?.name ?? 'Bot'
            return (
              <div key={id} className="tile-chip" role="listitem" ref={(el) => { if (el) el.style.setProperty('view-transition-name', vt(id)) }}>
                <button type="button" className="tile-chip-restore" aria-label={`Restore ${name}`} onClick={() => restore(id)}>{name}</button>
                <TileClose label={name} onClose={() => close(id)} />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
