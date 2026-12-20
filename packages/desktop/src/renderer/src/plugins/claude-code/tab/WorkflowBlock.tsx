import type { CodeSession } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { emit } from '../../../lib/bus'
import { Button } from '../../../ui'
import { tabApi } from './api'
import { capped, visible } from './clean'
import { taskLive } from './claude'
import type { Row } from './model'
import { t } from '../../../../../shared/i18n'

/** "Workflow started" in the transcript (T3's WorkflowOpeningBlock): the name, the agents its script runs grouped under it, the script, and Stop entire workflow, which ends the workflow and leaves the session running. */
export function WorkflowBlock({ row, session, sessionId }: { row: Extract<Row, { kind: 'workflow' }>; session: CodeSession; sessionId?: string }) {
  const task = session.tasks?.find((t) => t.id === row.taskId)
  const agents = (session.tasks ?? []).filter((t) => t.parentId === row.taskId)
  const live = !!task && taskLive(task.status)
  const [busy, setBusy] = useState(false)
  const [script, setScript] = useState<{ text: string; note?: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const title = row.name || row.description
  const stop = async () => { if (!sessionId) return; setBusy(true); setErr(null); try { await tabApi.control(sessionId, { op: 'stopTask', value: row.taskId }) } catch (e) { setErr(errText(e)) } finally { setBusy(false); emit('code:update', { sessionId }) } }
  const load = async (open: boolean) => {
    if (!open || script || !sessionId) return
    try { const r = await tabApi.workflowScript(sessionId, row.taskId); setScript({ text: r.script, ...(r.truncated ? { note: 'Cut at 256 KB.' } : {}) }) } catch (e) { setScript({ text: '', note: errText(e) }) }
  }
  return (
    <section className="ct-line ct-workflow" aria-label={`Workflow started: ${title}`} data-testid="ct-workflow" data-seq={row.seq}>
      <header>
        <Icon name="redo" size={12} /> <strong>{t('Workflow started')}</strong> {visible(title)}
        {task && <span className="ct-task-st"> {task.status.replace(/_/g, ' ')}</span>}
        {agents.length > 0 && <span className="tnum"> {t(' · {length} agent{v1}', { length: agents.length, v1: agents.length === 1 ? '' : 's' })}</span>}
        {live && sessionId && <Button size="sm" variant="ghost" className="ct-task-stop" data-testid="ct-workflow-stop" disabled={busy} onClick={() => void stop()}>{t('Stop entire workflow')}</Button>}
      </header>
      {row.description && row.description !== title && <p className="ct-line">{visible(row.description)}</p>}
      {agents.length > 0 && <ul aria-label={t('Workflow agents')}>{agents.map((a) => <li key={a.id} data-testid="ct-workflow-agent">{visible(a.description)} <span className="ct-task-st">{a.status.replace(/_/g, ' ')}</span></li>)}</ul>}
      {sessionId && <details onToggle={(e) => void load((e.currentTarget as HTMLDetailsElement).open)}><summary>{t('Script')}</summary>{script ? <><pre className="ct-task-detail" data-testid="ct-workflow-script">{capped(script.text, 20_000)}</pre>{script.note && <p className="ct-line">{script.note}</p>}</> : <p className="ct-line">{t('Loading…')}</p>}</details>}
      {err && <p className="ct-line" role="alert">{err}</p>}
    </section>
  )
}
