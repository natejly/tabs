import type { WorkflowJournalEntry, WorkflowRunView } from '@boathouse/protocol'
import { Button } from '../../ui'
import { Chip, Meta, Row } from '../../widgets/kit'
import { isEnded, progress, STATUS, when } from './lib'
import { t, tn, localeTag } from '../../../../shared/i18n'

const show = (v: unknown): string => { const s = typeof v === 'string' ? v : JSON.stringify(v, null, 1); return (s ?? '').slice(0, 600) }
const STEP_TONE = { ok: 'ok', error: 'bad', started: 'info' } as const

function Step({ j }: { j: WorkflowJournalEntry }) {
  return (
    <li className="wf-step">
      <Row><span className="grow truncate">{j.name}</span><Chip tone={STEP_TONE[j.state]}>{j.kind === 'agent' && j.state === 'started' ? t('Agent working') : j.state === 'started' ? t('In progress') : j.state === 'ok' ? t('Done') : t('Failed')}</Chip></Row>
      <Meta>{j.kind}{j.data?.threadId ? ` · agent thread ${j.data.threadId.slice(0, 8)}` : ''}{j.data?.wakeAt ? ` · wakes ${new Date(j.data.wakeAt).toLocaleString(localeTag(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}{j.data?.pool ? ` · pool ${j.data.pool}` : ''}</Meta>
      {j.error && <pre className="wf-pre mono">{j.error}</pre>}
      {j.state === 'ok' && j.value !== undefined && j.value !== null && <pre className="wf-pre mono">{show(typeof j.value === 'object' && j.value && 'summary' in j.value ? (j.value as { summary: unknown }).summary : j.value)}</pre>}
    </li>
  )
}

/** The side pane of a run: its steps and agent threads from the journal, with Resume and Cancel. */
export function RunPane({ run, busy, onResume, onCancel, onClose }: { run: WorkflowRunView; busy: boolean; onResume(): void; onCancel(): void; onClose(): void }) {
  const s = STATUS[run.status], p = progress(run.journal)
  const ended = isEnded(run)
  return (
    <aside className="wf-pane" aria-label={t('Run details')}>
      <Row><strong className="wg-title truncate grow">{run.title ?? run.workflow}</strong><Chip tone={s.tone}>{s.label}</Chip><Button variant="ghost" size="sm" icon="x" aria-label={t('Close run details')} onClick={onClose} /></Row>
      <Meta>{tn(p.total, '{workflow} v{version} · started {v2} · {done} of {n} step so far', '{workflow} v{version} · started {v2} · {done} of {n} steps so far', { workflow: run.workflow, version: run.version, v2: when(run.startedAt), done: p.done })}</Meta>
      {run.waiting && <Meta>{run.waiting.kind === 'ask' ? `Asking you: ${run.waiting.text ?? run.waiting.name}` : run.waiting.kind === 'queue' ? `Queued in ${run.waiting.pool}${run.waiting.ahead ? `, ${run.waiting.ahead} ahead` : ''}` : `Waiting on ${run.waiting.kind} "${run.waiting.name}"${run.waiting.wakeAt ? ` until ${new Date(run.waiting.wakeAt).toLocaleString(localeTag(), { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' })}` : ''}`}</Meta>}
      {run.error && <pre className="wf-pre mono">{run.error}</pre>}
      <div className="wg-actions">
        {(run.status === 'failed' || run.status === 'paused' || run.status === 'stopped') && <Button size="sm" variant="primary" loading={busy} onClick={onResume}>{t('Resume')}</Button>}
        {!ended && <Button size="sm" disabled={busy} onClick={onCancel}>{t('Cancel run')}</Button>}
      </div>
      <ol className="list wf-steps">{run.journal.map((j) => <Step key={j.id} j={j} />)}</ol>
      {run.journal.length === 0 && <p className="hint">{t('No steps yet.')}</p>}
      {ended && run.output !== undefined && run.output !== null && <><strong>{t('Result')}</strong><pre className="wf-pre mono">{show(run.output)}</pre></>}
    </aside>
  )
}
