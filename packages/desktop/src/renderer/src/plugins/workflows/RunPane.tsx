import { FULL_ACCESS_WARNING, type StepMode, type WorkflowJournalEntry, type WorkflowRunRow, type WorkflowRunView } from '@boathouse/protocol'
import { useState } from 'react'
import { askConfirm, Button, Select } from '../../ui'
import { Chip, Meta, Row } from '../../widgets/kit'
import { FreeAnswer } from './FreeAnswer'
import { OpenThread } from './OpenThread'
import { isEnded, progress, STATUS, when } from './lib'
import { t, tn, localeTag } from '../../../../shared/i18n'

const show = (v: unknown): string => { const s = typeof v === 'string' ? v : JSON.stringify(v, null, 1); return (s ?? '').slice(0, 600) }
const STEP_TONE = { ok: 'ok', error: 'bad', started: 'info' } as const
const dateTime = (at: number): string => new Date(at).toLocaleString(localeTag(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function Step({ j, here }: { j: WorkflowJournalEntry; here: boolean }) {
  return (
    <li className="wf-step">
      <Row><span className="grow truncate">{j.name}</span><Chip tone={STEP_TONE[j.state]}>{j.kind === 'agent' && j.state === 'started' ? t('Agent working') : j.state === 'started' ? t('In progress') : j.state === 'ok' ? t('Done') : t('Failed')}</Chip></Row>
      <Meta>{j.kind}{j.data?.wakeAt ? ` · wakes ${dateTime(j.data.wakeAt)}` : ''}{j.data?.pool ? ` · pool ${j.data.pool}${j.data.limit ? ` (${j.data.limit} at a time)` : ''}` : ''}</Meta>
      {here && j.data?.threadId && j.data.agentId && <div className="wg-actions"><OpenThread threadId={j.data.threadId} agentId={j.data.agentId} name={j.name} /></div>}
      {j.error && <pre className="wf-pre mono">{j.error}</pre>}
      {j.state === 'ok' && j.value !== undefined && j.value !== null && <pre className="wf-pre mono">{show(typeof j.value === 'object' && j.value && 'summary' in j.value ? (j.value as { summary: unknown }).summary : j.value)}</pre>}
      {j.data?.reason && <Meta>{t('Your reason: {reason}', { reason: j.data.reason })}</Meta>}
    </li>
  )
}

/** The question a run waits on: its options (or a free answer), an optional reason that goes into the run log, and Withdraw. */
function Question({ run, busy, onAnswer, pick, reasonRef }: { run: WorkflowRunRow; busy: boolean; onAnswer(choice: string | null, reason?: string): void; /** The answer a number key picked (Enter sends it). */ pick?: string | null; reasonRef?: (el: HTMLInputElement | null) => void }) {
  const [reason, setReason] = useState('')
  const w = run.waiting!
  return (
    <div className="wf-question stack gap-2">
      <Meta>{w.text ?? w.name}</Meta>
      <input ref={reasonRef} className="input" aria-label={t('Reason (optional)')} placeholder={t('Reason (optional, saved in the run log)')} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && pick) { e.preventDefault(); onAnswer(pick, reason) } }} />
      <div className="wg-actions">
        {!w.options?.length && <FreeAnswer disabled={busy} onSend={(c) => onAnswer(c, reason)} />}
        {(w.options ?? []).map((o, i) => <Button key={o} size="sm" variant={pick === o ? 'primary' : undefined} {...(pick !== undefined ? { tip: t('Answer {o}', { o }), shortcut: `${i + 1} ↵` } : {})} disabled={busy} onClick={() => onAnswer(o, reason)}>{o}</Button>)}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAnswer(null, reason)}>{t('Withdraw')}</Button>
      </div>
    </div>
  )
}

const MODES: { value: StepMode; label: string }[] = [{ value: 'ask', get label() { return t('Ask') } }, { value: 'auto_accept_edits', get label() { return t('Auto-accept edits') } }, { value: 'full_access', get label() { return t('Full access') } }]
/** What the workflow's agent steps may do without asking (owner only). Full access reuses the Skip permissions warning. */
export function StepAccess({ workflow, value, onChange }: { workflow: string; value: 'ask' | 'auto_accept_edits' | 'full_access'; onChange(mode: 'ask' | 'auto_accept_edits' | 'full_access'): void }) {
  const pick = async (v: string) => {
    const mode = v as StepMode
    if (mode === 'full_access' && !(await askConfirm({ title: t('Give {workflow} Full access?', { workflow }), body: FULL_ACCESS_WARNING, confirmLabel: t('Give Full access'), danger: true }))) return
    onChange(mode as 'ask' | 'auto_accept_edits' | 'full_access')
  }
  return (
    <Row>
      <Select label={t('Agent step access')} value={value} options={MODES} onChange={(v) => void pick(v)} />
      <span className="hint">{value === 'full_access' ? t('Steps run as under Skip permissions.') : value === 'auto_accept_edits' ? t('File edits inside a step\'s workspace need no approval.') : t('Every step asks as usual.')}</span>
    </Row>
  )
}

/** A run: its steps, agent threads, waits, signals, pools and result, with Resume, Cancel and answers. Used by the Workflows page (side pane) and by the Workflow run tab. */
export function RunPane({ run, busy, onResume, onCancel, onClose, onAnswer, onOpenTab, access, pick, reasonRef }: {
  run: WorkflowRunView & Partial<Pick<WorkflowRunRow, 'server'>>
  busy: boolean
  onResume(): void
  onCancel(): void
  onClose?(): void
  onAnswer?(choice: string | null, reason?: string): void
  onOpenTab?(): void
  /** Set for a run on this server only: the workflow's step mode (a linked computer's modes are set on that computer). */
  access?: { value: 'ask' | 'auto_accept_edits' | 'full_access'; onChange(mode: 'ask' | 'auto_accept_edits' | 'full_access'): void }
  /** Set by the Workflows page, whose number keys pick an answer. */
  pick?: string | null
  reasonRef?: (el: HTMLInputElement | null) => void
}) {
  const s = STATUS[run.status], p = progress(run.journal)
  const ended = isEnded(run)
  const w = run.waiting
  return (
    <aside className="wf-pane" aria-label={t('Run details')}>
      <Row><strong className="wg-title truncate grow">{run.title ?? run.workflow}</strong><Chip tone={s.tone}>{s.label}</Chip>{onOpenTab && <Button variant="ghost" size="sm" icon="popout" aria-label={t('Open in a tab')} onClick={onOpenTab} />}{onClose && <Button variant="ghost" size="sm" icon="x" aria-label={t('Close run details')} onClick={onClose} />}</Row>
      <Meta>{tn(p.total, '{workflow} v{version} · started {v2} · {done} of {n} step so far', '{workflow} v{version} · started {v2} · {done} of {n} steps so far', { workflow: run.workflow, version: run.version, v2: when(run.startedAt), done: p.done })}{run.server ? ` · ${run.server.label}` : ''}</Meta>
      {w && w.kind !== 'ask' && <Meta>{w.kind === 'queue' ? `Queued in ${w.pool}${w.ahead ? `, ${w.ahead} ahead` : ''}` : `Waiting on ${w.kind} "${w.name}"${w.channel ? ` (channel ${w.channel})` : ''}${w.wakeAt ? ` until ${dateTime(w.wakeAt)}` : ''}`}</Meta>}
      {w?.kind === 'ask' && (onAnswer ? <Question run={run} busy={busy} onAnswer={onAnswer} pick={pick} reasonRef={reasonRef} /> : <Meta>{`Asking you: ${w.text ?? w.name}`}</Meta>)}
      {run.error && <pre className="wf-pre mono">{run.error}</pre>}
      {access && <StepAccess workflow={run.workflow} value={access.value} onChange={access.onChange} />}
      <div className="wg-actions">
        {(run.status === 'failed' || run.status === 'paused' || run.status === 'stopped') && <Button size="sm" variant="primary" loading={busy} onClick={onResume}>{t('Resume')}</Button>}
        {!ended && <Button size="sm" disabled={busy} onClick={onCancel}>{t('Cancel run')}</Button>}
      </div>
      <ol className="list wf-steps">{run.journal.map((j) => <Step key={j.id} j={j} here={!run.server || run.server.id === 'this'} />)}</ol>
      {run.journal.length === 0 && <p className="hint">{t('No steps yet.')}</p>}
      {ended && run.output !== undefined && run.output !== null && <><strong>{t('Result')}</strong><pre className="wf-pre mono">{show(run.output)}</pre></>}
    </aside>
  )
}
