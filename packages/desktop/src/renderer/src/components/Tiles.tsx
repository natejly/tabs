import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Agent } from '@boathouse/protocol'
import { ScopedBot, useApp } from '../context'
import { TileCtx } from '../lib/tileContext'
import { MIN_RATIO, leafRects, leaves, neighbor, remove, setRatio, stacked, type Path, type TileNode, type Zone } from '../lib/tiles'
import { Chat } from './Chat'
import { Splitter, type Pane } from './Splitter'

/**
 * Split-screen chats. Shortcuts (Mod = ⌘ on Mac, Ctrl elsewhere), active only while tiles show:
 *   Mod+Alt+Arrow  focus the neighbouring tile (previous/next when the window is too narrow for side-by-side)
 *   Mod+Alt+1..4   focus tile n (reading order)
 *   Mod+Alt+X      close the focused tile (Mod+Alt+W is "close all windows" on macOS)
 * Focusing a tile selects its Bot and focuses its composer.
 */
const ARROWS: Record<string, Zone> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' }
const MAC = /Mac/.test(navigator.platform)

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

interface Actions { agents: Agent[]; focus: string; select(id: string): void; close(bot: string): void; popOut(bot: string): void; ratio(path: Path, r: number): void }

const Leaf = memo(function Leaf({ agent, focused, select, close, popOut }: { agent: Agent; focused: boolean; select(id: string): void; close(bot: string): void; popOut(bot: string): void }) {
  const info = useMemo(() => ({ focused, close: () => close(agent.id), popOut: () => popOut(agent.id) }), [focused, close, popOut, agent.id])
  const focus = () => { if (!focused) select(agent.id) }
  return (
    <div className={`tile${focused ? ' focused' : ''}`} data-bot={agent.id} role="group" aria-label={`${agent.name} tile`} onPointerDownCapture={focus} onFocusCapture={focus}>
      <ScopedBot agent={agent}><TileCtx.Provider value={info}><Chat /></TileCtx.Provider></ScopedBot>
    </div>
  )
})

function Node({ node, path, t }: { node: TileNode; path: Path; t: Actions }) {
  if ('bot' in node) {
    const agent = t.agents.find((a) => a.id === node.bot)
    return agent ? <Leaf agent={agent} focused={t.focus === node.bot} select={t.select} close={t.close} popOut={t.popOut} /> : null
  }
  return <Split node={node} path={path} t={t} />
}

function Split({ node, path, t }: { node: Extract<TileNode, { dir: string }>; path: Path; t: Actions }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const row = node.dir === 'row'
  const total = row ? w : h
  const pane: Pane = { size: node.ratio * total, set: (n) => total && t.ratio(path, n / total), min: total * MIN_RATIO, max: total * (1 - MIN_RATIO), def: total / 2, snapAt: 0 }
  return (
    <div ref={ref} className={`tile-split ${node.dir}`}>
      <div className="tile-a" style={{ flexBasis: `${node.ratio * 100}%` }}>
        <Node node={node.a} path={[...path, 'a']} t={t} />
        <Splitter pane={pane} edge={row ? 'right' : 'bottom'} label="Resize tiles" />
      </div>
      <div className="tile-b"><Node node={node.b} path={[...path, 'b']} t={t} /></div>
    </div>
  )
}

export function Tiles({ layout, onLayout }: { layout: TileNode; onLayout(l: TileNode | null): void }) {
  const { agents, selectedId, select } = useApp()
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const focus = selectedId ?? ''
  const narrow = w > 0 && stacked(layout, w, h)
  const ids = leaves(layout)

  const L = useRef(layout); L.current = layout
  const F = useRef(focus); F.current = focus
  const close = useCallback((bot: string) => {
    const rest = leaves(L.current).filter((x) => x !== bot)
    onLayout(remove(L.current, bot))
    if (F.current === bot && rest[0]) select(rest[0])
  }, [onLayout, select])
  const popOut = useCallback((bot: string) => { onLayout(remove(L.current, bot)); select(bot) }, [onLayout, select])
  const ratio = useCallback((path: Path, r: number) => onLayout(setRatio(L.current, path, r)), [onLayout])

  useEffect(() => {
    const go = (id: string | null | undefined) => {
      if (!id) return
      select(id)
      setTimeout(() => ref.current?.querySelector<HTMLTextAreaElement>(`[data-bot="${id}"] textarea`)?.focus(), 0)
    }
    const onKey = (e: KeyboardEvent) => {
      if (!(MAC ? e.metaKey : e.ctrlKey) || !e.altKey || e.shiftKey) return
      const dir = ARROWS[e.code]
      const n = /^Digit([1-4])$/.exec(e.code)
      if (dir) {
        const i = ids.indexOf(focus)
        go(narrow ? ids[i + (dir === 'left' || dir === 'top' ? -1 : 1)] : neighbor(leafRects(layout, w, h), focus, dir))
      } else if (n) go(ids[Number(n[1]) - 1])
      else if (e.code === 'KeyX') { if (ids.includes(focus)) close(focus) }
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [layout, ids.join(), focus, narrow, w, h, select, close, ref])

  const t: Actions = { agents, focus, select, close, popOut, ratio }
  return (
    <div ref={ref} className="tiles">
      {narrow ? (
        <>
          <div className="tile-tabs" role="tablist" aria-label="Tiled chats">
            {ids.map((id) => (
              <button key={id} role="tab" className={`tile-tab${id === focus ? ' on' : ''}`} aria-selected={id === focus} data-bot-tab={id} onClick={() => select(id)}>
                {agents.find((a) => a.id === id)?.name ?? 'Bot'}
              </button>
            ))}
          </div>
          <Node node={{ bot: ids.includes(focus) ? focus : ids[0] }} path={[]} t={t} />
        </>
      ) : <Node node={layout} path={[]} t={t} />}
    </div>
  )
}
