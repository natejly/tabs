import type { Agent, ThreadInfo } from '@boathouse/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { notifyError } from '../context'
import { botStyleOf } from '../lib/botColor'
import { panelItemOf } from '../lib/library'
import { setThreads, splitThreads, threadStatus, threadsOf, threadTitle, STATUS_LABEL, useThreadsTick } from '../lib/threads'
import { tabBadge, tabIcon, tabTitle } from '../lib/tabKinds'
import { leaves } from '../lib/tiles'
import { itemTab, openTab, wbDispatch, type OpenTab, type WbState, type WbTab } from '../lib/workbench'
import { parsePreviewUrl, previewLabel } from '../../../shared/previewUrl'
import { Avatar, ContextMenu, type MenuItem } from '../ui'
import { AllThreads, PeekCard } from './AllThreads'
import { Icon } from './icons'

/** The tab being dragged (dragover cannot read dataTransfer). Panes read it to offer the five-way drop target. */
export const TAB_MIME = 'application/x-boathouse-tab'
let dragging: string | null = null
export const draggedTab = (): string | null => dragging

const PEEK_DELAY = 350
type Menu = { x: number; y: number; t: WbTab }
type Peek = { t: ThreadInfo; x: number; y: number; instant: boolean }

/** The strip: one row of tabs for the whole window. Each Bot's tabs wear its colour and sit together with a small gap before the next Bot's. */
export function WorkTabs({ wb, agents, closeTab, activate }: { wb: WbState; agents: Agent[]; closeTab(t: WbTab): void; activate(id: string): void }) {
  useThreadsTick()
  const [menu, setMenu] = useState<Menu | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [peek, setPeek] = useState<Peek | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [plus, setPlus] = useState(false)
  const peekTimer = useRef(0)
  const row = useRef<HTMLDivElement>(null)
  const focus = wb.tabs.find((t) => t.id === wb.focus)
  const focusBot = agents.find((a) => a.id === focus?.botId)
  const tiled = new Set(wb.layout ? leaves(wb.layout) : [])
  const threadOf = (t: WbTab) => threadsOf(t.botId).find((x) => x.id === t.ref)

  useEffect(() => { if (wb.focus) row.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(wb.focus)}"]`)?.scrollIntoView({ inline: 'nearest', block: 'nearest' }) }, [wb.focus])
  const hidePeek = () => { clearTimeout(peekTimer.current); setPeek(null) }
  useEffect(() => () => clearTimeout(peekTimer.current), [])
  const showPeek = (t: ThreadInfo, el: HTMLElement, instant: boolean) => {
    clearTimeout(peekTimer.current)
    const r = el.getBoundingClientRect()
    const go = () => setPeek({ t, x: Math.max(8, Math.min(r.left, window.innerWidth - 300)), y: r.bottom - 2, instant })
    if (instant) go(); else peekTimer.current = window.setTimeout(go, PEEK_DELAY)
  }

  const rename = (t: WbTab, title: string) => { setRenaming(null); const v = title.trim(); if (v && v !== threadOf(t)?.title) api.patchThread(t.botId, t.ref, { title: v }).catch(notifyError) }
  const pin = (t: WbTab) => { wbDispatch({ t: 'pin', id: t.id }); if (t.kind === 'thread') api.patchThread(t.botId, t.ref, { pinned: !t.pinned }).catch(notifyError) }
  const items = (t: WbTab): MenuItem[] => [
    { label: t.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => pin(t) },
    ...(t.kind === 'thread' ? [{ label: 'Rename', icon: 'edit' as const, onSelect: () => setRenaming(t.id) }] : []),
    ...(wb.focus && wb.focus !== t.id && !tiled.has(t.id) && tiled.size < 4 ? [{ label: 'Open to the right', icon: 'panel' as const, onSelect: () => wbDispatch({ t: 'drop', id: t.id, target: wb.focus!, zone: 'right' }) }] : []),
    { label: 'Close', icon: 'x', onSelect: () => closeTab(t) },
    ...(t.kind === 'thread' ? [{ label: 'Delete thread', icon: 'trash' as const, danger: true, onSelect: () => { closeTab(t); api.deleteThread(t.botId, t.ref).catch(notifyError) } }] : []),
  ]

  const onKeys = (e: React.KeyboardEvent) => {
    const els = [...(row.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
    const i = els.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { // Alt+arrows move the tab
      e.preventDefault(); e.stopPropagation()
      const t = wb.tabs[i], to = wb.tabs[i + (e.key === 'ArrowRight' ? 1 : -1)]
      if (t && to) { hidePeek(); wbDispatch({ t: 'move', id: t.id, before: to.id }); requestAnimationFrame(() => row.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i + (e.key === 'ArrowRight' ? 1 : -1)]?.focus()) }
      return
    }
    const to = e.key === 'ArrowRight' ? (i + 1) % els.length : e.key === 'ArrowLeft' ? (i - 1 + els.length) % els.length : e.key === 'Home' ? 0 : e.key === 'End' ? els.length - 1 : -1
    if (to >= 0) { e.preventDefault(); e.stopPropagation(); els[to]!.focus() }
    else if (e.key === 'F2') { e.preventDefault(); const t = wb.tabs[i]; if (t?.kind === 'thread') setRenaming(t.id) }
  }

  // The All threads panel is scoped to the focused tab's Bot.
  const list = focusBot ? threadsOf(focusBot.id) : []
  const openSession = focusBot?.currentSessionId ?? ''
  const { all: live, archived, more } = useMemo(() => splitThreads(list, focus?.kind === 'thread' ? focus.ref : openSession, 99), [list, focus, openSession])

  return (
    <div className="wb-strip" data-wb-strip
      onDragOver={(e) => { if (dragging && tiled.has(dragging)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
      onDrop={(e) => { if (dragging && tiled.has(dragging)) { e.preventDefault(); wbDispatch({ t: 'closePane', id: dragging }); dragging = null; setDrag(null) } }}>
      <div className="wb-tabs" role="tablist" aria-label="Open tabs" ref={row} onKeyDown={onKeys}>
        {wb.tabs.map((t, n) => {
          const bot = agents.find((a) => a.id === t.botId)
          const on = t.id === wb.focus
          const th = t.kind === 'thread' ? threadOf(t) : undefined
          const st = th && threadStatus(th)
          const title = th ? threadTitle(th) : tabTitle(t)
          const gap = n > 0 && wb.tabs[n - 1]!.botId !== t.botId
          if (renaming === t.id && th) return (
            <input key={t.id} className="thread-rename" autoFocus defaultValue={th.title} aria-label="Thread name" maxLength={80}
              onFocus={(e) => e.currentTarget.select()} onBlur={(e) => rename(t, e.currentTarget.value)}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(null) }} />
          )
          return (
            <div key={t.id} role="presentation" className={`wb-tab bot-scope${on ? ' on' : ''}${tiled.has(t.id) ? ' tiled' : ''}${gap ? ' gap' : ''}${drag === t.id ? ' dragging' : ''}`} style={botStyleOf(bot)} data-tab={t.id}>
              <button type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className="wb-tab-btn" draggable
                title={title}
                onClick={() => { hidePeek(); activate(t.id) }} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); closeTab(t) } }}
                onContextMenu={(e) => { e.preventDefault(); hidePeek(); setMenu({ x: e.clientX, y: e.clientY, t }) }}
                onPointerEnter={(e) => { if (th && !drag && e.pointerType !== 'touch') showPeek(th, e.currentTarget, false) }} onPointerLeave={hidePeek}
                onFocus={(e) => { if (th && e.currentTarget.matches(':focus-visible')) showPeek(th, e.currentTarget, true) }} onBlur={hidePeek}
                onDragStart={(e) => { hidePeek(); dragging = t.id; setDrag(t.id); document.documentElement.classList.add('dnd'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(TAB_MIME, t.id); e.dataTransfer.setData('text/plain', title) }}
                onDragEnd={() => { dragging = null; setDrag(null); document.documentElement.classList.remove('dnd') }}
                onDragOver={(e) => { if (dragging && dragging !== t.id) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move' } }}
                onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (dragging) wbDispatch({ t: 'move', id: dragging, before: t.id }); dragging = null; setDrag(null) }}>
                {t.kind === 'thread' && bot ? <span className="wb-ava" aria-hidden="true"><Avatar agent={bot} size={16} /></span> : <span className="wb-glyph" aria-hidden="true"><Icon name={tabIcon(t)} size={14} /></span>}
                {t.pinned && <span className="thread-pin" role="img" aria-label="Pinned"><Icon name="pin" size={10} /></span>}
                <span className="thread-label truncate">{title}</span>
                {tabBadge(t) && <span className="wb-badge" title="Part of a compare">{tabBadge(t)}</span>}
                {st && <span className={`thread-state ${st}`} role="img" aria-label={st === 'working' ? 'Working' : STATUS_LABEL[st]} />}
                {t.kind === 'canvas' && <span className="wb-live" role="img" aria-label="Live" />}
                {t.dirty && <span className="wb-dirty" role="img" aria-label="Unsaved changes" />}
              </button>
              <button type="button" className="wb-x" aria-label={`Close ${title}`} tabIndex={-1} onClick={() => closeTab(t)}><Icon name="x" size={10} /></button>
            </div>
          )
        })}
      </div>
      {focusBot && list.length > 1 && <AllThreads agentId={focusBot.id} cur={openSession} live={live} archived={archived} hidden={more.length} flagged={live.some((t) => threadStatus(t) === 'needs')}
        open={all} onToggle={setAll}
        onOpen={(t) => { setAll(false); openTab({ kind: 'thread', ref: t.id, botId: focusBot.id, title: t.title }) }}
        onNew={() => { setAll(false); void newThread(focusBot.id) }} />}
      <Plus agents={agents} defaultBot={focusBot?.id ?? agents[0]?.id ?? ''} open={plus} onToggle={setPlus} />
      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={items(menu.t)} />}
      {peek && createPortal(<PeekCard t={peek.t} x={peek.x} y={peek.y} instant={peek.instant} />, document.body)}
    </div>
  )
}

/** A fresh thread for `botId`, opened as a tab. */
export async function newThread(botId: string): Promise<void> {
  try {
    const t = await api.newThread(botId)
    setThreads(botId, [t, ...threadsOf(botId).filter((x) => x.id !== t.id)])
    openTab({ kind: 'thread', ref: t.id, botId, title: t.title })
  } catch (e) { notifyError(e) }
}

type Step = 'menu' | 'file' | 'canvas' | 'preview'
/** "+": New thread, Open file, Open canvas, Open preview, for a chosen Bot. */
function Plus({ agents, defaultBot, open, onToggle }: { agents: Agent[]; defaultBot: string; open: boolean; onToggle(v: boolean): void }) {
  const [bot, setBot] = useState(defaultBot)
  const [step, setStep] = useState<Step>('menu')
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<{ item: import('../lib/panel').PanelItem; at: number }[] | null>(null)
  const [url, setUrl] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) { setBot(defaultBot); setStep('menu'); setQ(''); setUrl(''); setRows(null) } }, [open, defaultBot])
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onToggle(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && box.current?.contains(document.activeElement)) { e.preventDefault(); e.stopPropagation(); onToggle(false) } }
    window.addEventListener('mousedown', down); window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('keydown', key, true) }
  }, [open, onToggle])
  useEffect(() => {
    if (!open || (step !== 'file' && step !== 'canvas')) return
    let off = false
    setRows(null)
    api.library({ kind: step, agentId: bot, limit: 100 }).then((p) => { if (!off) setRows(p.items.flatMap((i) => { const item = panelItemOf(i); return item ? [{ item, at: i.updatedAt ?? 0 }] : [] })) }).catch((e) => { if (!off) { setRows([]); notifyError(e) } })
    return () => { off = true }
  }, [open, step, bot])
  const done = (t: OpenTab) => { onToggle(false); openTab(t) }
  const shown = (rows ?? []).filter((r) => !q.trim() || r.item.title.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 50)
  const goPreview = () => {
    const r = parsePreviewUrl(url.trim())
    if (r.ok) done({ kind: 'preview', ref: r.url, botId: bot, title: previewLabel(r.url) })
    else notifyError(new Error(r.reason))
  }
  return (
    <div className="thread-more wb-plus" ref={box}>
      <button type="button" className="thread-new" data-shortcut="thread" aria-label="New tab" aria-haspopup="menu" aria-expanded={open} onClick={() => onToggle(!open)}><Icon name="plus" size={14} /></button>
      {open && (
        <div className="thread-menu wb-menu" role="dialog" aria-label="New tab">
          <label className="wb-for">For
            <select className="input" value={bot} onChange={(e) => setBot(e.target.value)} aria-label="For Bot">{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          </label>
          {step === 'menu' && (
            <div className="wb-items">
              <button type="button" className="wb-item-btn" onClick={() => { onToggle(false); void newThread(bot) }}><Icon name="newchat" size={14} />New thread<span className="kbd">⌘N</span></button>
              <button type="button" className="wb-item-btn" onClick={() => setStep('file')}><Icon name="file" size={14} />Open file</button>
              <button type="button" className="wb-item-btn" onClick={() => setStep('canvas')}><Icon name="panel" size={14} />Open canvas</button>
              <button type="button" className="wb-item-btn" onClick={() => setStep('preview')}><Icon name="globe" size={14} />Open preview</button>
            </div>
          )}
          {(step === 'file' || step === 'canvas') && (
            <div className="wb-pick">
              <input className="input" type="search" autoFocus placeholder={step === 'file' ? 'Search files' : 'Search canvases'} aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="wb-list" role="listbox" aria-label={step === 'file' ? 'Files' : 'Canvases'}>
                {rows === null && <div className="thread-empty" role="presentation">Loading…</div>}
                {rows && !shown.length && <div className="thread-empty" role="presentation">Nothing here yet.</div>}
                {shown.map(({ item }) => { const tab = itemTab(item, bot); return tab && <button key={`${item.type}:${item.id}`} type="button" role="option" aria-selected={false} className="wb-item-btn" onClick={() => done(tab)}><Icon name={step === 'file' ? 'file' : 'panel'} size={14} /><span className="truncate">{item.title}</span></button> })}
              </div>
              <button type="button" className="btn sm ghost" onClick={() => setStep('menu')}>Back</button>
            </div>
          )}
          {step === 'preview' && (
            <form className="wb-pick" onSubmit={(e) => { e.preventDefault(); goPreview() }}>
              <input className="input" autoFocus placeholder="localhost:3000" aria-label="Local address" value={url} onChange={(e) => setUrl(e.target.value)} />
              <div className="wb-row"><button type="button" className="btn sm ghost" onClick={() => setStep('menu')}>Back</button><button type="submit" className="btn sm primary" disabled={!url.trim()}>Open</button></div>
            </form>
          )}
        </div>
      )}
    </div>
  )
}
