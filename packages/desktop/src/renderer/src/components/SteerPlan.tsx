import type { Entry } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { latestPlan, pendingApproval, planHead, progress, showCard, stepRows, type StepRow } from '../lib/steerPlan'
import { BotCrewmate } from './crewmate/BotCrewmate'
import './steerplan.css'

const Svg = ({ children, size = 12, vb = 12 }: { children: React.ReactNode; size?: number; vb?: number }) => <svg width={size} height={size} viewBox={`0 0 ${vb} ${vb}`} aria-hidden="true">{children}</svg>
const PauseIcon = () => <Svg><rect x="1.5" y="1" width="3.2" height="10" rx="1" fill="currentColor" /><rect x="7.3" y="1" width="3.2" height="10" rx="1" fill="currentColor" /></Svg>
const PlayIcon = () => <Svg><polygon points="2,0.5 11,6 2,11.5" fill="currentColor" /></Svg>
const PencilIcon = () => <Svg size={13}><polygon points="8.6,0.6 11.4,3.4 4,10.8 0.8,11.2 1.2,8" fill="currentColor" /></Svg>
const SkipIcon = () => <Svg size={13}><polygon points="0.5,1 6,6 0.5,11" fill="currentColor" /><polygon points="5.5,1 11,6 5.5,11" fill="currentColor" /></Svg>

/** Scroll the real approval card into view and flash it. */
function showApproval(entryId: string) {
  const el = document.getElementById(`entry-${entryId}`)
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.classList.remove('entry-flash'); void el.offsetWidth; el.classList.add('entry-flash')
  setTimeout(() => el.classList.remove('entry-flash'), 2200)
}

/** The live plan at the top of a running thread: numbered steps, skip / edit of steps that have not started, Pause at the next step boundary (plugins/steerplan). */
export function SteerPlan({ agentId, entries, sessionId, busy }: { agentId: string; entries: Entry[]; sessionId: string; busy: boolean }) {
  const { agents } = useApp()
  const [collapsed, setCollapsed] = useState(false)
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null)
  const [wait, setWait] = useState(false)
  const plan = latestPlan(entries)
  const rows = stepRows(plan?.todos ?? [], pendingApproval(entries), plan?.pause === 'held')
  const list = useRef<HTMLOListElement>(null)
  const curId = (rows.find((r) => r.status === 'running' || r.status === 'needs') ?? rows.find((r) => r.status === 'next'))?.id
  useEffect(() => { list.current?.querySelector(`[data-step="${curId}"]`)?.scrollIntoView({ block: 'nearest' }) }, [curId, collapsed]) // keep the current step in view inside the card's own scroll
  if (!plan || !showCard(rows, busy, plan.pause)) return null
  const bot = agents.find((a) => a.id === agentId) ?? { id: agentId, name: 'Bot' }
  const paused = !!plan.pause
  const head = planHead(rows, plan.pause, agents.find((a) => a.id === agentId)?.status)
  const { done, total } = progress(rows)
  const act = (p: Promise<unknown>) => { setWait(true); p.catch(notifyError).finally(() => setWait(false)) }
  const save = () => {
    const e = editing
    setEditing(null)
    const row = rows.find((r) => r.id === e?.id)
    if (e && row && e.draft.trim() && e.draft.trim() !== row.text) act(api.steerEdit(agentId, sessionId, e.id, e.draft))
  }
  const cur = rows.find((r) => r.status === 'running' || r.status === 'needs') ?? rows.find((r) => r.status === 'next')
  const shown = collapsed ? (cur ? [cur] : []) : rows

  const icon = (r: StepRow) => {
    if (r.status === 'done') return <span className="sp-ico done"><Svg size={12} vb={10}><polygon points="1,5.4 2.4,4 4,5.6 7.6,1.8 9,3.2 4,8.4" fill="currentColor" /></Svg></span>
    if (r.status === 'running') return <span className="sp-ico bare"><BotCrewmate agent={bot} mood={paused ? 'sleeping' : 'working'} size={20} /></span>
    if (r.status === 'needs') return <span className="sp-ico needs" aria-hidden="true">!</span>
    if (r.status === 'failed') return <span className="sp-ico failed" aria-hidden="true">×</span>
    return <span className={`sp-ico ${r.status}`} aria-hidden="true">{r.n}</span>
  }
  const LABEL: Record<StepRow['status'], string> = { done: 'Done', running: 'Running', needs: 'Needs you', next: 'Next', skipped: 'Skipped', failed: 'Failed' }

  return (
    <section className={`steer-plan tone-${head.tone}`} aria-label="Plan" data-paused={paused || undefined}>
      <header className="sp-head">
        <button type="button" className="sp-toggle" aria-expanded={!collapsed} onClick={() => setCollapsed((v) => !v)}>
          <span className={`sp-chev${collapsed ? '' : ' open'}`} aria-hidden="true"><Svg size={10} vb={10}><polygon points="2,1 8,5 2,9" fill="currentColor" /></Svg></span>
          <span className="sp-title">Plan</span>
        </button>
        <span className="sp-prog tnum">{done} of {total} done</span>
        <span className="sp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><i style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} /></span>
        <span className="sp-spacer" />
        <span className={`sp-chip ${head.tone}`} role="status"><span className="sp-dot" aria-hidden="true" />{head.label}</span>
        <button type="button" className="btn sm sp-pause" aria-pressed={paused} disabled={wait} onClick={() => act(api.steerPause(agentId, sessionId, !paused))}>
          {paused ? <PlayIcon /> : <PauseIcon />}{paused ? 'Resume' : 'Pause'}
        </button>
      </header>
      <ol className="sp-rows" ref={list}>
        {shown.map((r) => (
          <li key={r.id} className={`sp-row st-${r.status}`} data-step={r.id} data-status={r.status}>
            <div className="sp-line">
              {icon(r)}
              <div className="sp-main">
                {editing?.id === r.id
                  ? <input className="sp-edit" aria-label="Step text" autoFocus value={editing.draft} maxLength={300} onChange={(e) => setEditing({ id: r.id, draft: e.target.value })} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') setEditing(null) }} />
                  : <span className="sp-text">{r.text}{r.edited && <span className="sp-tag">edited</span>}</span>}
                <span className="sp-sub">{r.sub ?? (r.status === 'running' ? 'Running now' : '')}{r.status === 'needs' && r.approval && <button type="button" className="sp-show" onClick={() => showApproval(r.approval!.entryId)}>Show</button>}</span>
              </div>
              <span className="sr-only">{LABEL[r.status]}</span>
              <div className="sp-acts">
                {r.open && !editing && <>
                  <button type="button" className="sp-ib" aria-label={`Edit step ${r.n}`} title="Edit" disabled={wait} onClick={() => setEditing({ id: r.id, draft: r.text })}><PencilIcon /></button>
                  <button type="button" className="sp-ib" aria-label={`Skip step ${r.n}`} title="Skip" disabled={wait} onClick={() => act(api.steerSkip(agentId, sessionId, r.id, true))}><SkipIcon /></button>
                </>}
                {r.status === 'skipped' && r.byOwner && <button type="button" className="sp-restore" disabled={wait} onClick={() => act(api.steerSkip(agentId, sessionId, r.id, false))}>Restore</button>}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
