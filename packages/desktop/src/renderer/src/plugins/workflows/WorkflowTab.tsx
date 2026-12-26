import type { WorkflowRunView, WorkflowsView } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { req } from '../../api'
import { Chat } from '../../components/Chat'
import { ScopedBot, useApp } from '../../context'
import { ErrorBanner } from '../../pages/common'
import { registerTabKind, type TabViewProps } from '../../lib/tabKinds'
import { useEvents } from '../../useEvents'
import { useStreamActive } from '../../components/KeepAlive'
import { Spinner } from '../../ui'
import { answerBody, parseRunRef, serverQuery } from './lib'
import { RunPane } from './RunPane'
import { t } from '../../../../shared/i18n'

/** One workflow run in a Stage tab: steps, agent threads, waits, signals, pools and the result, with Resume, Cancel and answers. `ref` is the run id (`<server>/<id>` for a run on a linked computer). */
function WorkflowTab({ tab, setTitle }: TabViewProps) {
  const { server, id } = parseRunRef(tab.ref)
  const [run, setRun] = useState<WorkflowRunView | null>(null)
  const [modes, setModes] = useState<WorkflowsView['modes']>({})
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const q = serverQuery(server)
  const load = useCallback(() => {
    req<WorkflowRunView>('GET', `/api/workflows/runs/${encodeURIComponent(id)}${q}`).then((r) => { setRun(r); setTitle(r.title ?? r.workflow); setErr(null) }).catch(setErr)
    if (!server) req<WorkflowsView>('GET', '/api/workflows').then((v) => setModes(v.modes ?? {})).catch(() => {})
  }, [id, q, server, setTitle])
  useEffect(load, [load])
  useEvents({ enabled: useStreamActive(), onOpen: load, onMessage: (m) => { if (m.channel === 'workflows' && (m.data as { id?: string }).id === id && !server) load() } }, [id, server, load])
  useEffect(() => { if (!server) return; const t = setInterval(load, 15_000); return () => clearInterval(t) }, [server, load]) // a linked computer sends no live events
  const act = (p: Promise<unknown>) => { setBusy(true); p.then(() => setErr(null)).catch(setErr).finally(() => { setBusy(false); load() }) }
  const base = `/api/workflows/runs/${encodeURIComponent(id)}`
  return (
    <div className="wf wf-tab" data-testid="workflow-tab">
      <ErrorBanner error={err} onRetry={load} />
      {!run && !err && <Spinner />}
      {run && (
        <RunPane
          run={{ ...run, ...(server ? { server: { id: server, label: server } } : {}) }}
          busy={busy}
          onResume={() => act(req('POST', `${base}/resume${q}`))}
          onCancel={() => act(req('POST', `${base}/cancel${q}`))}
          onAnswer={(choice, reason) => run.waiting && act(req('POST', `${base}/answer${q}`, answerBody(run.waiting.name, choice, reason)))}
          access={server ? undefined : { value: modes[run.workflow] ?? 'ask', onChange: (mode) => act(req('PUT', `/api/workflows/modes/${encodeURIComponent(run.workflow)}`, { mode })) }}
        />
      )}
      {run && run.journal.length === 0 && !err && <p className="hint">{t('Steps appear here as the run reaches them.')}</p>}
    </div>
  )
}

/** An agent step's thread, read only but live. `tab.ref` is the thread id. */
function StepThread({ tab }: TabViewProps) {
  const { agents } = useApp()
  const agent = agents.find((a) => a.id === tab.botId)
  if (!agent) return null
  return <div className="wb-item"><ScopedBot agent={agent} sessionId={tab.ref}><Chat readOnly watch={t('Workflow step · read only')} /></ScopedBot></div>
}

registerTabKind({ kind: 'wfstep', icon: 'chat', title: (t) => t.title || 'Workflow step', component: StepThread })
registerTabKind({ kind: 'workflow', icon: 'routines', title: (t) => t.title || 'Workflow run', component: WorkflowTab })
