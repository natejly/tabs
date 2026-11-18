import type { Entry } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { latestPlan, pendingApproval, planDiff, planHead, progress, showCard, stepRows, type StepRow } from '../lib/steerPlan'
import { Icon } from './icons'
import './steerplan.css'
import { Button } from '../ui'

const Svg = ({ children, size = 12, vb = 12 }: { children: React.ReactNode; size?: number; vb?: number }) => <svg width={size} height={size} viewBox={`0 0 ${vb} ${vb}`} aria-hidden="true">{children}</svg>
const PauseIcon = () => <Svg><rect x="1.5" y="1" width="3.2" height="10" rx="1" fill="currentColor" /><rect x="7.3" y="1" width="3.2" height="10" rx="1" fill="currentColor" /></Svg>
const PlayIcon = () => <Svg><polygon points="2,0.5 11,6 2,11.5" fill="currentColor" /></Svg>
const PencilIcon = () => <Svg size={13}><polygon points="8.6,0.6 11.4,3.4 4,10.8 0.8,11.2 1.2,8" fill="currentColor" /></Svg>
const UpIcon = () => <Svg size={13}><polygon points="6,2 11,9 1,9" fill="currentColor" /></Svg>
const DownIcon = () => <Svg size={13}><polygon points="6,10 11,3 1,3" fill="currentColor" /></Svg>
const PlusIcon = () => <Svg size={13}><rect x="5.2" y="1" width="1.6" height="10" rx="0.8" fill="currentColor" /><rect x="1" y="5.2" width="10" height="1.6" rx="0.8" fill="currentColor" /></Svg>
const XIcon = () => <Svg size={13}><polygon points="1.6,0.5 6,4.9 10.4,0.5 11.5,1.6 7.1,6 11.5,10.4 10.4,11.5 6,7.1 1.6,11.5 0.5,10.4 4.9,6 0.5,1.6" fill="currentColor" /></Svg>
const SkipIcon = () => <Svg size={13}><polygon points="0.5,1 6,6 0.5,11" fill="currentColor" /><polygon points="5.5,1 11,6 5.5,11" fill="currentColor" /></Svg>

/** Scroll the real approval card into view and flash it. */
function showApproval(entryId: string) {
  const el = document.getElementById(`entry-${entryId}`)
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.classList.remove('entry-flash'); void el.offsetWidth; el.classList.add('entry-flash')
  setTimeout(() => el.classList.remove('entry-flash'), 2200)
}

/** The plan at the top of a thread: numbered steps; edit, skip, retry, add, remove and move steps that have not run; ask the Bot to replan; Pause at the next step boundary (plugins/steerplan). */
export function SteerPlan({ agentId, entries, sessionId, busy }: { agentId: string; entries: Entry[]; sessionId: string; busy: boolean }) {
  const { agents, tasks } = useApp()
  const more = useRef<HTMLDetailsElement>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null)
  const [wait, setWait] = useState(false)
  const [adding, setAdding] = useState<{ after?: string; draft: string; chain: boolean } | null>(null)
  const [confirm, setConfirm] = useState<{ id: string; text?: string; message: string } | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const plan = latestPlan(entries)
  const rows = stepRows(plan?.todos ?? [], pendingApproval(entries), plan?.pause === 'held')
  const list = useRef<HTMLOListElement>(null)
  const curId = (rows.find((r) => r.status === 'running' || r.status === 'needs') ?? rows.find((r) => r.status === 'next'))?.id
  useEffect(() => { list.current?.querySelector(`[data-step="${curId}"]`)?.scrollIntoView({ block: 'nearest' }) }, [curId, collapsed]) // keep the current step in view inside the card's own scroll
  if (!plan || !showCard(rows, plan.replan)) return null
  // Stopped by the owner: one quiet line, not a pinned "Ready" card with steps.
  if (plan.stopped && !busy && !plan.replan) { const p = progress(rows); return <div className="sp-stopped tnum" role="status">Stopped · {p.done} of {p.total} done</div> }
  const bot = agents.find((a) => a.id === agentId) ?? { id: agentId, name: 'Bot' }
  const paused = !!plan.pause
  const head = planHead(rows, plan.pause, agents.find((a) => a.id === agentId)?.status, busy)
  const proposal = plan.replan?.status === 'proposed' ? plan.replan : undefined
  const writing = plan.replan?.status === 'asking' && busy
  const { done, total } = progress(rows)
  // The run's workers (subagents and background commands), from the existing task state: counted for the line above the card and under the running step.
  const mine = tasks.filter((t) => t.agentId === agentId && t.kind !== 'cli' && (!t.sessionId || t.sessionId === sessionId))
  const nRun = mine.filter((t) => t.status === 'running').length
  const nDone = mine.filter((t) => t.status === 'done').length
  const closeMore = () => { if (more.current) more.current.open = false }
  const chipShown = paused || head.pausing || head.tone === 'needs'
  const act = (p: Promise<unknown>) => { setWait(true); p.catch(notifyError).finally(() => setWait(false)) }
  const save = () => {
    const e = editing
    setEditing(null)
    const row = rows.find((r) => r.id === e?.id)
    if (e && row && e.draft.trim() && e.draft.trim() !== row.text) act(api.steerEdit(agentId, sessionId, e.id, e.draft))
  }
  const retry = (id: string, text?: string, ok?: boolean) => {
    setWait(true); setConfirm(null)
    api.steerRetry(agentId, sessionId, id, { ...(text ? { text } : {}), ...(ok ? { confirm: true } : {}) })
      .then((r) => { if (r.confirm) setConfirm({ id, ...(text ? { text } : {}), message: r.confirm }) })
      .catch(notifyError).finally(() => setWait(false))
  }
  const addStep = () => {
    const a = adding
    setAdding(null)
    if (a?.draft.trim()) act(api.steerAdd(agentId, sessionId, a.draft, a.after, a.chain))
  }
  const ask = () => { const t = asking; setAsking(null); if (t !== null) act(api.steerReplan(agentId, sessionId, t.trim() || undefined)) }
  const cur = rows.find((r) => r.status === 'running' || r.status === 'needs') ?? rows.find((r) => r.status === 'next')
  const shown = collapsed ? (cur ? [cur] : []) : rows

  const icon = (r: StepRow) => {
    if (r.status === 'done') return <span className="sp-ico done" aria-hidden="true"><Svg size={12} vb={10}><polygon points="1,5.4 2.4,4 4,5.6 7.6,1.8 9,3.2 4,8.4" fill="currentColor" /></Svg></span>
    if (r.status === 'running') return <span className="sp-ico run" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="3" cy="7" r="1.1" fill="currentColor" /><circle cx="7" cy="7" r="1.1" fill="currentColor" /><circle cx="11" cy="7" r="1.1" fill="currentColor" /></svg></span>
    if (r.status === 'needs') return <span className="sp-ico needs" aria-hidden="true">!</span>
    if (r.status === 'failed') return <span className="sp-ico failed" aria-hidden="true">×</span>
    return <span className={`sp-ico ${r.status}`} aria-hidden="true" />
  }
  const addForm = () => adding && (
    <div className="sp-addform">
      <input className="sp-edit" aria-label="New step" placeholder="What should happen?" autoFocus value={adding.draft} maxLength={300} onChange={(e) => setAdding({ ...adding, draft: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') addStep(); else if (e.key === 'Escape') setAdding(null) }} />
      <label className="sp-chain"><input type="checkbox" checked={adding.chain} onChange={(e) => setAdding({ ...adding, chain: e.target.checked })} />Wait for the step above</label>
      <Button type="button" disabled={wait || !adding.draft.trim()} onClick={addStep} size="sm">Add</Button>
    </div>
  )
  const LABEL: Record<StepRow['status'], string> = { done: 'Done', running: 'Running', needs: 'Needs you', next: 'Next', skipped: 'Skipped', failed: 'Failed' }

  return (
    <section className={`steer-plan tone-${head.tone}`} aria-label="Plan" data-paused={paused || undefined}>
      <span className="sr-only sp-prog tnum">{done} of {total} done</span>
      <div className={`sp-above${nRun || nDone || chipShown ? ' has' : ''}`}>
        <span className={`sp-chip ${head.tone}${chipShown ? '' : ' sr-only'}`} role="status"><span className="sp-dot" aria-hidden="true" />{head.label}</span>
        {(nRun > 0 || nDone > 0) && <span className="sp-workers tnum">{nDone > 0 && `${nDone} worker${nDone === 1 ? '' : 's'} done${nRun > 0 ? ', ' : ''}`}{nRun > 0 && <b>{nRun} running</b>}</span>}
      </div>
      <div className="sp-card">
      <details ref={more} className="sp-more" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) e.currentTarget.open = false }}>
        <summary aria-label="Plan options"><Icon name="moreH" size={14} /></summary>
        <div className="sp-menu">
          {(busy || paused) && <button type="button" className="sp-pause" aria-pressed={paused} disabled={wait} onClick={() => { closeMore(); act(api.steerPause(agentId, sessionId, !paused)) }}>{paused ? <PlayIcon /> : <PauseIcon />}{paused ? 'Resume' : 'Pause'}</button>}
          {!busy && !paused && !plan.replan && <button type="button" className="sp-quiet" disabled={wait} onClick={() => { closeMore(); setAsking('') }}>Ask {bot.name} to replan</button>}
          <button type="button" aria-pressed={collapsed} onClick={() => { closeMore(); setCollapsed((v) => !v) }}>{collapsed ? 'Show all steps' : 'Show current step only'}</button>
        </div>
      </details>
      {asking !== null && !plan.replan && (
        <div className="sp-ask">
          <input className="sp-edit" aria-label="What changed" placeholder="What changed? (optional)" autoFocus value={asking} maxLength={1000} onChange={(e) => setAsking(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ask(); else if (e.key === 'Escape') setAsking(null) }} />
          <Button type="button" disabled={wait} onClick={ask} size="sm">Ask {bot.name}</Button>
        </div>
      )}
      {writing && <div className="sp-note" role="status">{bot.name} is writing a new plan.</div>}
      {proposal && (() => {
        const d = planDiff(proposal.base ?? [], plan.todos)
        return (
          <div className="sp-diff" role="group" aria-label="New plan">
            <div className="sp-diff-title">{bot.name} suggests a new plan{proposal.ask ? <span className="sp-diff-ask"> for “{proposal.ask}”</span> : null}</div>
            <ul className="sp-diff-list">
              {d.removed.map((t) => <li key={`r${t.id}`} className="rm"><span className="sp-mark" aria-hidden="true">−</span><span className="sp-text">{t.content}</span><span className="sr-only">Removed</span></li>)}
              {d.changed.map((c) => <li key={`c${c.after.id}`} className="ch"><span className="sp-mark" aria-hidden="true">~</span><span className="sp-text">{c.after.content}<span className="sp-was">was: {c.before.content}</span></span><span className="sr-only">Changed</span></li>)}
              {d.added.map((t) => <li key={`a${t.id}`} className="ad"><span className="sp-mark" aria-hidden="true">+</span><span className="sp-text">{t.content}</span><span className="sr-only">Added</span></li>)}
            </ul>
            <div className="sp-diff-foot">
              <span className="sp-sub">{d.kept} step{d.kept === 1 ? '' : 's'} unchanged{rows.some((r) => r.status === 'done') ? '; finished steps stay as they are' : ''}</span>
              <span className="sp-spacer" />
              <Button type="button" disabled={wait} onClick={() => act(api.steerReplanAnswer(agentId, sessionId, false))} size="sm">Keep current</Button>
              <Button type="button" disabled={wait} onClick={() => act(api.steerReplanAnswer(agentId, sessionId, true))} variant="primary" size="sm">Use this plan</Button>
            </div>
          </div>
        )
      })()}
      {!proposal && <ol className="sp-rows" ref={list}>
        {shown.map((r) => (
          <li key={r.id} className={`sp-row st-${r.status}`} data-step={r.id} data-status={r.status}>
            <div className="sp-line">
              {icon(r)}
              <div className="sp-main">
                {editing?.id === r.id
                  ? <input className="sp-edit" aria-label="Step text" autoFocus value={editing.draft} maxLength={300} onChange={(e) => setEditing({ id: r.id, draft: e.target.value })} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') setEditing(null) }} />
                  : <span className="sp-text">{r.text}{r.edited && <span className="sp-tag">edited</span>}</span>}
                <span className="sp-sub">{r.status === 'running' && nRun > 0 ? `${nRun} running task${nRun === 1 ? '' : 's'}` : r.status === 'next' || (r.status === 'skipped' && !r.byOwner) ? '' : r.sub ?? (r.status === 'running' && !busy ? 'Stopped here' : '')}{r.status === 'needs' && r.approval && <button type="button" className="sp-show" onClick={() => showApproval(r.approval!.entryId)}>Show</button>}</span>
              </div>
              <span className="sr-only">{LABEL[r.status]}</span>
              <div className="sp-acts">
                {editing?.id === r.id && r.status === 'failed' && <button type="button" className="sp-retry" disabled={wait || !editing.draft.trim()} onMouseDown={(e) => e.preventDefault()} onClick={() => { const t = editing.draft; setEditing(null); retry(r.id, t) }}>Save and retry</button>}
                {!editing && r.status === 'failed' && <button type="button" className="sp-retry" aria-label={`Retry step ${r.n}`} disabled={wait} onClick={() => retry(r.id)}>Retry</button>}
                {!editing && <>
                  {r.can.edit && <button type="button" className="sp-ib" aria-label={`Edit step ${r.n}`} title="Edit" disabled={wait} onClick={() => setEditing({ id: r.id, draft: r.text })}><PencilIcon /></button>}
                  {r.can.skip && <button type="button" className="sp-ib" aria-label={`Skip step ${r.n}`} title="Skip" disabled={wait} onClick={() => act(api.steerSkip(agentId, sessionId, r.id, true))}><SkipIcon /></button>}
                  {r.can.up && <button type="button" className="sp-ib" aria-label={`Move step ${r.n} up`} title="Move up" disabled={wait} onClick={() => act(api.steerMove(agentId, sessionId, r.id, 'up'))}><UpIcon /></button>}
                  {r.can.down && <button type="button" className="sp-ib" aria-label={`Move step ${r.n} down`} title="Move down" disabled={wait} onClick={() => act(api.steerMove(agentId, sessionId, r.id, 'down'))}><DownIcon /></button>}
                  {r.can.remove && <button type="button" className="sp-ib" aria-label={`Remove step ${r.n}`} title="Remove" disabled={wait} onClick={() => act(api.steerRemove(agentId, sessionId, r.id))}><XIcon /></button>}
                  <button type="button" className="sp-ib" aria-label={`Add a step after step ${r.n}`} title="Add a step after" disabled={wait} onClick={() => setAdding({ after: r.id, draft: '', chain: true })}><PlusIcon /></button>
                </>}
                {r.status === 'skipped' && r.byOwner && <button type="button" className="sp-restore" disabled={wait} onClick={() => act(api.steerSkip(agentId, sessionId, r.id, false))}>Restore</button>}
              </div>
            </div>
            {confirm?.id === r.id && (
              <div className="sp-confirm" role="alert">
                <span>{confirm.message}</span>
                <button type="button" className="sp-restore" disabled={wait} onClick={() => retry(r.id, confirm.text, true)}>Run again</button>
                <button type="button" className="sp-restore" onClick={() => setConfirm(null)}>Cancel</button>
              </div>
            )}
            {adding?.after === r.id && addForm()}
          </li>
        ))}
      </ol>}
      {!proposal && !editing && (adding && adding.after === undefined ? addForm() : <div className="sp-foot"><button type="button" className="sp-add" disabled={wait} onClick={() => setAdding({ draft: '', chain: true })}><PlusIcon />Add a step</button></div>)}
      </div>
    </section>
  )
}
