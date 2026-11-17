import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { isPage, visibleFor } from '../lib/browserTabs'
import { useStageScope } from './useStageScope'
import { botStyleOf } from '../lib/botColor'
import { openItem, setSegment, stageDispatch, useStage, type StageItem } from '../lib/stage'
import { tabIcon, tabTitle } from '../lib/tabKinds'
import { webUrlOf } from '../lib/webTab'
import { PAGE_MIME } from '../lib/pageAttach'
import { Avatar } from '../ui'
import { Favicon } from './Favicon'
import { Icon } from './icons'
import { useCloseItem } from './useCloseItem'

/** Pages a Bot is driving (its own browser) are listed apart from what the owner opened. */
const driven = (i: StageItem): boolean => i.kind === 'botweb' || i.kind === 'browser'
const urlOf = (i: StageItem): string | undefined => (i.kind === 'web' ? webUrlOf(i.ref) || undefined : i.kind === 'browser' && /^https?:\/\//i.test(i.ref) ? i.ref : undefined)

/**
 * "<current title> ▾ · N open": everything open on the Stage that is not a tab of the strip, grouped "Yours" (this Bot's files and panels) and "Bots are using" (other Bots' items), (Details, Computer and Context are segments of the panel).
 * ponytail: rows show favicon + title, not page thumbnails (a snapshot per page costs a capture each); add when main can hand out cheap thumbnails.
 */
export function StageSwitcher({ all = false }: { /** The Stage is hidden: list every item (the strip is not showing). */ all?: boolean }) {
  const { agents, select } = useApp()
  const { owner, bots } = useStageScope()
  const st = useStage()
  const close = useCloseItem()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const cur = st.items.find((i) => i.id === st.current)
  const bot = (id: string) => agents.find((a) => a.id === id)
  const needs = agents.filter((a) => a.status === 'waiting')
  const drivers = [...new Set(st.items.filter(driven).map((i) => i.botId))].flatMap((id) => bot(id) ?? [])
  const face = needs[0] ?? drivers[0]
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); root.current?.querySelector('button')?.focus() } }
    const away = () => setOpen(false) // a click in a page moves focus to its webview, not a pointerdown here
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key, true); window.addEventListener('blur', away)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true); window.removeEventListener('blur', away) }
  }, [open])
  // Pages of this view are tabs in the strip; everything else is listed here, other Bots' pages included.
  const rows = useMemo(() => (all ? st.items : st.items.filter((i) => !(isPage(i) && visibleFor(i, bots)))), [st.items, bots, all])
  const groups = useMemo(() => [{ label: 'Yours', rows: rows.filter((i) => visibleFor(i, bots)) }, { label: 'Bots are using', rows: rows.filter((i) => !visibleFor(i, bots)) }].filter((g) => g.rows.length), [rows, bots])
  const n = rows.length
  const pick = (id: string) => { const it = st.items.find((i) => i.id === id), other = !!it && !visibleFor(it, bots); if (other) select(it!.botId); const to = other ? it!.botId : owner; if (to) setSegment(to, 'Browser'); stageDispatch({ t: 'focus', id }); setOpen(false) } // another Bot's item: that Bot's Stage comes with it
  const status = (i: StageItem): string | null => {
    const b = bot(i.botId)
    return !driven(i) || !b ? null : b.status === 'waiting' ? 'Needs you' : 'Driving'
  }
  if (!n && !needs.length) return null
  return (
    <div className="sw" ref={root}>
      <button type="button" className="sw-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`${cur ? tabTitle(cur) : 'Nothing current'}, ${n} open`} onClick={() => setOpen((o) => !o)}>
        {face && (
          <span className="sw-face bot-scope" style={botStyleOf(face)} title={needs[0] ? `${face.name} needs you` : `${face.name} is using a page`}>
            <Avatar agent={face} size={18} />{needs[0] && <span className="sw-needs" aria-hidden="true" />}
          </span>
        )}
        <span className="sw-title truncate">{cur ? tabTitle(cur) : 'Nothing open'}</span>
        <span className="sw-caret" aria-hidden="true"><Icon name="chevron" size={12} /></span>
        {n > 0 && <span className="sw-count">· {n} open</span>}
      </button>
      {open && (
        <div className="sw-menu" role="menu" aria-label="Open on the Stage">
          {groups.map((g) => (
            <div key={g.label} role="group" aria-label={g.label}>
              <div className="sw-head">{g.label}</div>
              {g.rows.map((i) => {
                const b = bot(i.botId), s = status(i)
                return (
                  <div key={i.id} className={`sw-row${i.id === st.current ? ' on' : ''}`} data-item={i.id}>
                    <button type="button" role="menuitem" className="sw-pick" onClick={() => pick(i.id)} draggable={i.kind === 'web' || i.kind === 'browser'} onDragStart={(e) => { e.dataTransfer.setData(PAGE_MIME, i.id); e.dataTransfer.effectAllowed = 'copy' }}>
                      <span className="sw-ico">{urlOf(i) ? <Favicon url={urlOf(i)} size={16} /> : <Icon name={tabIcon(i)} size={16} />}</span>
                      <span className="sw-name truncate">{tabTitle(i)}</span>
                      {driven(i) && b && <span className="sw-bot bot-scope" style={botStyleOf(b)}><Avatar agent={b} size={16} /></span>}
                      {s && <span className={`sw-status${s === 'Needs you' ? ' needs' : ''}`}>{s}</span>}
                      {i.dirty && <span className="sw-dirty" role="img" aria-label="Unsaved changes" />}
                    </button>
                    {st.current && st.current !== i.id && st.shown && !st.split?.includes(i.id) && (
                      <button type="button" className="sw-act" aria-label={`Open ${tabTitle(i)} beside`} title="Open beside" onClick={() => { openItem({ kind: i.kind, ref: i.ref, botId: i.botId, title: i.title }, { beside: true }); setOpen(false) }}><Icon name="panel" size={14} /></button>
                    )}
                    <button type="button" className="sw-act" aria-label={`Close ${tabTitle(i)}`} onClick={() => close(i.id)}><Icon name="x" size={12} /></button>
                  </div>
                )
              })}
            </div>
          ))}
          {!n && <div className="sw-none">Nothing else is open.</div>}
        </div>
      )}
    </div>
  )
}
