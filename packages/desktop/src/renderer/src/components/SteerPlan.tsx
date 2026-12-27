import type { Entry, PlanItem } from '@boathouse/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useApp } from '../context'
import { latestPlan, pendingApproval, progress, showCard, stepRows, type StepRow } from '../lib/steerPlan'
import { Collapse } from './entries/Collapse'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'
import './steerplan.css'

const LABEL: Record<StepRow['status'], string> = { done: 'Done', running: 'Running', needs: 'Needs you', next: 'Next', skipped: 'Cancelled', failed: 'Failed', stopped: 'Not finished' }
const DONE_MS = 4000

function StepIcon({ status }: { status: StepRow['status'] }) {
  if (status === 'done') return <span className="sp-ico done" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M4 8.4 6.9 11 12 5.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
  if (status === 'needs') return <span className="sp-ico needs" aria-hidden="true">!</span>
  if (status === 'failed') return <span className="sp-ico failed" aria-hidden="true">×</span>
  return <span className={`sp-ico ${status === 'running' ? 'run' : status}`} aria-hidden="true" />
}

/** The steps as read-only rows: status icon, text, and a muted line for what a step needs to say. The owner does not edit a Bot's list. */
export function PlanRows({ rows, nRun = 0, listRef }: { rows: StepRow[]; nRun?: number; listRef?: React.Ref<HTMLOListElement> }) {
  return (
    <ol className="sp-rows" ref={listRef}>
      {rows.map((r) => {
        const sub = r.status === 'running' && nRun > 0 ? `${nRun} running task${nRun === 1 ? '' : 's'}` : r.status === 'next' || r.status === 'skipped' ? '' : r.sub ?? ''
        return (
          <li key={r.id} className={`sp-row st-${r.status}`} data-step={r.id} data-status={r.status}>
            <StepIcon status={r.status} />
            <span className="sp-main">
              <span className={`sp-text${r.status === 'running' ? ' shimmer' : ''}`}>{r.text}</span>
              {sub && <span className="sp-sub">{sub}</span>}
            </span>
            <span className="sr-only">{LABEL[r.status]}</span>
          </li>
        )
      })}
    </ol>
  )
}

/**
 * The Bot's plan, docked just above the composer while it has open steps (it floats over the bottom of the transcript, in the composer wrap, so it never moves the composer).
 * Collapsed to one line (the current step and "3 of 7"); the chevron opens the list, capped at 40% of the chat. An approval card takes priority and collapses it. When the plan finishes
 * it reads "Done · 7 of 7" for a few seconds, then hides. The card itself stays in the transcript as a one-line record (PlanRecord).
 */
export function SteerDock({ agentId, entries, sessionId, busy }: { agentId: string; entries: Entry[]; sessionId: string; busy: boolean }) {
  const { tasks } = useApp()
  const [open, setOpen] = useState(false)
  const [maxH, setMaxH] = useState(280)
  const [fin, setFin] = useState(false)
  const root = useRef<HTMLElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const was = useRef<{ id: string; open: boolean } | undefined>(undefined)
  const plan = latestPlan(entries)
  const approval = pendingApproval(entries)
  const mine = tasks.filter((t) => t.agentId === agentId && t.kind !== 'cli' && (!t.sessionId || t.sessionId === sessionId))
  const nRun = mine.filter((t) => t.status === 'running').length
  const rows = stepRows(plan?.todos ?? [], approval, plan?.pause === 'held', !busy && nRun === 0) // a worker still running keeps its step running, not "Not finished"
  const live = !!plan && showCard(rows)
  const { done, total } = progress(rows)
  const cur = rows.find((r) => r.status === 'running' || r.status === 'needs') ?? rows.find((r) => r.status === 'next' || r.status === 'stopped' || r.status === 'failed')
  const expanded = open
  useEffect(() => { if (approval?.approvalId) setOpen(false) }, [approval?.approvalId]) // a card to answer comes first: it folds the plan once, then the owner's click wins

  // The plan just finished (it had open steps a moment ago): say so briefly, then hide.
  useEffect(() => {
    const w = was.current
    was.current = plan ? { id: plan.entryId, open: live } : undefined
    if (!plan || live || !w || w.id !== plan.entryId || !w.open || total === 0) return
    setFin(true)
  }, [plan?.entryId, live, total]) // eslint-disable-line react-hooks/exhaustive-deps
  // The hide timer lives apart from the effect above: a step count or card that changes inside the window re-runs that one, and its cleanup used to cancel the timer, leaving "Done" on screen for good.
  useEffect(() => {
    if (!fin) return
    const t = setTimeout(() => setFin(false), DONE_MS)
    return () => clearTimeout(t)
  }, [fin])
  useEffect(() => { if (live) setFin(false) }, [live])
  useLayoutEffect(() => {
    if (!expanded) return
    const fit = () => { const h = root.current?.closest('.chat')?.clientHeight; if (h) setMaxH(Math.round(h * 0.4)) }
    fit(); window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [expanded])
  const curId = cur?.id
  useEffect(() => { if (expanded) list.current?.querySelector(`[data-step="${curId}"]`)?.scrollIntoView?.({ block: 'nearest' }) }, [curId, expanded])
  if (!plan || (!live && !fin)) return null

  const stopped = !!plan.stopped && !busy && live
  const state = fin && !live ? 'done' : stopped ? 'stopped' : approval ? 'needs' : 'work'
  const lead = state === 'done' ? 'Done' : state === 'stopped' ? 'Stopped' : expanded ? 'Plan' : cur?.text ?? 'Working' // expanded, the list shows the current step: the header just names the plan
  return (
    <section ref={root} className={`sp-dock st-${state}${expanded ? ' open' : ''}`} aria-label={t('Plan')} data-state={state} data-chat-dock>
      <button type="button" className="sp-bar" aria-expanded={expanded} aria-controls={`sp-list-${plan.entryId}`} onClick={() => setOpen((v) => !v)}>
        {expanded && (state === 'work' || state === 'needs') ? <Icon name="tasks" size={16} /> : <StepIcon status={state === 'done' ? 'done' : state === 'stopped' ? 'stopped' : cur?.status ?? 'next'} />}
        <span className="sp-cur">{lead}</span>
        <span className="sp-count tnum">{state === 'done' ? `· ${done} of ${total}` : `${done} of ${total}`}</span>
        <span className="sp-chev" aria-hidden="true"><Icon name="chevron" size={14} /></span>
      </button>
      <Collapse open={expanded} id={`sp-list-${plan.entryId}`} lazy><div className="sp-body" style={{ maxHeight: maxH }}><PlanRows rows={rows} nRun={nRun} listRef={list} /></div></Collapse>{/* the one chat disclosure that used to pop open */}
    </section>
  )
}

/** A plan card in the transcript: one quiet line ("Plan · 3 of 7 done"), expandable to the steps. Updates live, like the dock. */
export function PlanRecord({ todos, entry }: { todos: PlanItem[]; entry: Entry }) {
  const { agents, tasks } = useApp()
  const idle = agents.find((a) => a.id === entry.agentId)?.status === 'idle' && !tasks.some((t) => t.agentId === entry.agentId && t.kind !== 'cli' && t.status === 'running')
  const rows = stepRows(todos, undefined, false, idle)
  const { done, total } = progress(rows)
  return (
    <details className="sp-record">
      <summary><Icon name="tasks" size={14} /><span>{t('Plan')}</span><span className="sp-count tnum">{t('· {done} of {total} done', { done, total })}</span><span className="sp-chev" aria-hidden="true"><Icon name="chevron" size={14} /></span></summary>
      <PlanRows rows={rows} />
    </details>
  )
}
