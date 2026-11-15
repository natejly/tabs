import type { Agent, ThreadInfo } from '@boathouse/protocol'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { notifyError } from '../context'
import { botStyleOf } from '../lib/botColor'
import { setThreads, threadStatus, threadsOf, threadTitle, STATUS_LABEL, useThreadsTick } from '../lib/threads'
import { tabIcon, tabKindOf, tabTitle } from '../lib/tabKinds'
import { Favicon } from './Favicon'
import { browserTabLabel, webUrlOf } from '../lib/webTab'
import { leaves } from '../lib/tiles'
import { groupedTabs } from '../lib/tabGroup'
import { openNewTab } from '../lib/newTab'
import { openTab, paneTab, replaceTab, wbDispatch, type WbState, type WbTab } from '../lib/workbench'
import { Avatar, ContextMenu, type MenuItem } from '../ui'
import { PeekCard } from './AllThreads'
import { Icon } from './icons'

/** The tab being dragged (dragover cannot read dataTransfer). Panes read it to offer the five-way drop target. */
export const TAB_MIME = 'application/x-boathouse-tab'
let dragging: string | null = null
export const draggedTab = (): string | null => dragging

const PEEK_DELAY = 350
/** A tab kind's own hover preview (registered with the kind), shown after the same short delay as a thread's. */
function TabPeek({ tab, x, y }: { tab: WbTab; x: number; y: number }) {
  const C = tabKindOf(tab.kind)?.peek
  return C ? <C tab={tab} x={x} y={y} /> : null
}

type Menu = { x: number; y: number; t: WbTab }
type Peek = { t?: ThreadInfo; tab?: WbTab; x: number; y: number; instant: boolean }

/** The strip: one row of tabs for the whole window. Each Bot's tabs wear its colour and sit together with a small gap before the next Bot's. */
export function WorkTabs({ wb, agents, closeTab, activate }: { wb: WbState; agents: Agent[]; closeTab(t: WbTab): void; activate(id: string): void }) {
  useThreadsTick()
  const [menu, setMenu] = useState<Menu | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [peek, setPeek] = useState<Peek | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const peekTimer = useRef(0)
  const row = useRef<HTMLDivElement>(null)
  const focus = paneTab(wb, wb.focus)
  const focusBot = agents.find((a) => a.id === focus?.botId)
  const tiled = new Set(wb.layout ? leaves(wb.layout) : [])
  const { order, grouped } = groupedTabs(wb.tabs, wb.layout ? leaves(wb.layout) : [])
  const threadOf = (t: WbTab) => threadsOf(t.botId).find((x) => x.id === t.ref)

  const scrollTab = (tab: HTMLElement | null) => {
    const strip = row.current
    if (!strip || !tab) return
    const left = tab.offsetLeft - strip.offsetLeft - 12, right = left + tab.offsetWidth + 24
    if (left < strip.scrollLeft) strip.scrollLeft = left
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth
  }
  useEffect(() => { if (wb.focus) scrollTab(row.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(wb.focus)}"]`) ?? null) }, [wb.focus])
  const hidePeek = () => { clearTimeout(peekTimer.current); setPeek(null) }
  useEffect(() => () => clearTimeout(peekTimer.current), [])
  const showPeek = (what: { t: ThreadInfo } | { tab: WbTab }, el: HTMLElement, instant: boolean) => {
    clearTimeout(peekTimer.current)
    const r = el.getBoundingClientRect()
    const go = () => setPeek({ ...what, x: Math.max(8, Math.min(r.left, window.innerWidth - 300)), y: r.bottom - 2, instant })
    if (instant) go(); else peekTimer.current = window.setTimeout(go, PEEK_DELAY)
  }

  const rename = (t: WbTab, title: string) => { setRenaming(null); const v = title.trim(); if (v && v !== threadOf(t)?.title) api.patchThread(t.botId, t.ref, { title: v }).catch(notifyError) }
  const pin = (t: WbTab) => { wbDispatch({ t: 'pin', id: t.id }); if (t.kind === 'thread') api.patchThread(t.botId, t.ref, { pinned: !t.pinned }).catch(notifyError) }
  const items = (t: WbTab): MenuItem[] => [
    { label: t.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => pin(t) },
    ...(t.kind === 'thread' && !threadOf(t)?.main ? [{ label: 'Rename', icon: 'edit' as const, onSelect: () => setRenaming(t.id) }] : []),
    ...(wb.focus && wb.focus !== t.id && !tiled.has(t.id) && tiled.size < 4 ? [{ label: 'Open to the right', icon: 'panel' as const, onSelect: () => wbDispatch({ t: 'drop', id: t.id, target: wb.focus!, zone: 'right' }) }] : []),
    { label: 'Close', icon: 'x', onSelect: () => closeTab(t) },
    ...(t.kind === 'thread' && !threadOf(t)?.main ? [{ label: 'Delete thread', icon: 'trash' as const, danger: true, onSelect: () => { closeTab(t); api.deleteThread(t.botId, t.ref).catch(notifyError) } }] : []),
  ]

  const onKeys = (e: React.KeyboardEvent) => {
    const els = [...(row.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
    const i = els.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { // Alt+arrows move the tab
      e.preventDefault(); e.stopPropagation()
      const t = order[i], to = order[i + (e.key === 'ArrowRight' ? 1 : -1)]
      if (t && to) { hidePeek(); wbDispatch({ t: 'move', id: t.id, before: to.id }); requestAnimationFrame(() => row.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i + (e.key === 'ArrowRight' ? 1 : -1)]?.focus()) }
      return
    }
    const to = e.key === 'ArrowRight' ? (i + 1) % els.length : e.key === 'ArrowLeft' ? (i - 1 + els.length) % els.length : e.key === 'Home' ? 0 : e.key === 'End' ? els.length - 1 : -1
    if (to >= 0) { e.preventDefault(); e.stopPropagation(); els[to]!.focus() }
    else if (e.key === 'F2') { e.preventDefault(); const t = order[i]; if (t?.kind === 'thread' && !threadOf(t)?.main) setRenaming(t.id) }
  }

  return (
    <div className="wb-strip" data-wb-strip
      onDragOver={(e) => { if (dragging && tiled.has(dragging)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
      onDrop={(e) => { if (dragging && tiled.has(dragging)) { e.preventDefault(); wbDispatch({ t: 'closePane', id: dragging }); dragging = null; setDrag(null) } }}>
      <div className="wb-tabs" role="tablist" aria-label="Open tabs" ref={row} onKeyDown={onKeys} style={{ '--tab-count': order.length } as CSSProperties}>
        {order.map((t, n) => {
          const bot = agents.find((a) => a.id === t.botId)
          const on = t.id === wb.focus
          const th = t.kind === 'thread' ? threadOf(t) : undefined
          const st = th && threadStatus(th)
          const title = th?.main && bot ? bot.name : th ? threadTitle(th) : tabTitle(t)
          const label = t.kind === 'web' ? browserTabLabel('you', undefined, title) : t.kind === 'browser' || t.kind === 'botweb' ? browserTabLabel('bot', bot?.name, title) : title
          const closable = t.kind !== 'main'
          const prev = order[n - 1], next = order[n + 1]
          const g = grouped.has(t.id), inPrev = g && !!prev && grouped.has(prev.id), inNext = g && !!next && grouped.has(next.id)
          const gap = n > 0 && (inPrev ? false : g || grouped.has(prev!.id) || prev!.botId !== t.botId)
          if (renaming === t.id && th) return (
            <input key={t.id} className="thread-rename" autoFocus defaultValue={th.title} aria-label="Thread name" maxLength={80}
              onFocus={(e) => e.currentTarget.select()} onBlur={(e) => rename(t, e.currentTarget.value)}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(null) }} />
          )
          return (
            <div key={t.id} role="presentation" className={`wb-tab bot-scope${t.kind === 'web' ? ' plain' : ''}${on ? ' on' : ''}${tiled.has(t.id) ? ' tiled' : ''}${gap ? ' gap' : ''}${g ? ' grouped' : ''}${inPrev ? ' g-mid' : ''}${inNext ? ' g-join' : ''}${drag === t.id ? ' dragging' : ''}${order.length > 10 ? ' crowded' : ''}`} style={botStyleOf(bot)} data-tab={t.id}>
              <button type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className="wb-tab-btn" draggable
                aria-label={label} title={label}
                onClick={() => { hidePeek(); activate(t.id) }} onAuxClick={(e) => { if (closable && e.button === 1) { e.preventDefault(); closeTab(t) } }}
                onContextMenu={(e) => { e.preventDefault(); hidePeek(); setMenu({ x: e.clientX, y: e.clientY, t }) }}
                onPointerEnter={(e) => { if (drag || e.pointerType === 'touch') return; if (th) showPeek({ t: th }, e.currentTarget, false); else if (tabKindOf(t.kind)?.peek) showPeek({ tab: t }, e.currentTarget, false) }} onPointerLeave={hidePeek}
                onFocus={(e) => { scrollTab(e.currentTarget.closest<HTMLElement>('.wb-tab')); if (th && e.currentTarget.matches(':focus-visible')) showPeek({ t: th }, e.currentTarget, true) }} onBlur={hidePeek}
                onDragStart={(e) => { hidePeek(); dragging = t.id; setDrag(t.id); document.documentElement.classList.add('dnd'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(TAB_MIME, t.id); e.dataTransfer.setData('text/plain', title) }}
                onDragEnd={() => { dragging = null; setDrag(null); document.documentElement.classList.remove('dnd') }}
                onDragOver={(e) => { if (dragging && dragging !== t.id) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move' } }}
                onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (dragging) wbDispatch({ t: 'move', id: dragging, before: t.id }); dragging = null; setDrag(null) }}>
                {t.kind === 'web' || t.kind === 'browser'
                  ? <span className="wb-glyph" aria-hidden="true"><Favicon url={t.kind === 'web' ? webUrlOf(t.ref) : t.ref} size={14} probe={t.kind === 'browser'} fallback={t.kind === 'browser' && bot ? <Avatar agent={bot} size={16} /> : <Icon name={tabIcon(t)} size={14} />} /></span>
                  : t.kind === 'thread' && bot ? <span className="wb-ava" aria-hidden="true"><Avatar agent={bot} size={16} /></span> : <span className="wb-glyph" aria-hidden="true"><Icon name={tabIcon(t)} size={14} /></span>}
                {t.pinned && <span className="thread-pin" role="img" aria-label="Pinned"><Icon name="pin" size={10} /></span>}
                <span className="thread-label truncate">{label}</span>
                {st && <span className={`thread-state ${st}`} role="img" aria-label={st === 'working' ? 'Working' : STATUS_LABEL[st]} />}
                {t.kind === 'canvas' && <span className="wb-live" role="img" aria-label="Live" />}
                {t.dirty && <span className="wb-dirty" role="img" aria-label="Unsaved changes" />}
              </button>
              {closable && <button type="button" className="wb-x" aria-label={`Close ${label}`} tabIndex={-1} onClick={() => closeTab(t)}><Icon name="x" size={10} /></button>}
            </div>
          )
        })}
      </div>
      <div className="thread-more wb-plus">
        <button type="button" className="thread-new" data-shortcut="thread" aria-label="New tab" onClick={() => { const b = focusBot?.id ?? agents[0]?.id; if (b) openNewTab(b) }}><Icon name="plus" size={14} /></button>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={items(menu.t)} />}
      {peek && createPortal(peek.t ? <PeekCard t={peek.t} x={peek.x} y={peek.y} instant={peek.instant} /> : peek.tab && <TabPeek tab={peek.tab} x={peek.x} y={peek.y} />, document.body)}
    </div>
  )
}

/** A fresh thread for `botId`, opened as a tab (or in place of the blank tab `replaceId`). */
export async function newThread(botId: string, replaceId?: string, opts: { beside?: boolean; focus?: boolean } = {}): Promise<void> {
  try {
    const t = await api.newThread(botId)
    setThreads(botId, [t, ...threadsOf(botId).filter((x) => x.id !== t.id)])
    const tab = { kind: 'thread', ref: t.id, botId, title: t.title }
    if (replaceId) replaceTab(replaceId, tab); else openTab(tab, opts)
  } catch (e) { notifyError(e) }
}
