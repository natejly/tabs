import { useStreamActive } from './KeepAlive'
import type { Entry, Task } from '@boathouse/protocol'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { mergeEntries } from '../lib/entries'
import { subagentThread, withResult, type ThreadLine } from '../lib/subagents'
import { useEvents } from '../useEvents'
import { Markdown } from './Markdown'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

const STATUS: Record<Task['status'], string> = { running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Stopped' }

/** Read-only, live transcript between the orchestrator and one subagent. */
export function SubagentThread({ agentId, task, sessionId, onBack }: { agentId: string; task: Task; sessionId?: string; /** Set where the thread replaces a list in place; a tab closes instead. */ onBack?(): void }) {
  const worker = task.worker ?? task.id
  const childSession = `sub:${worker}`
  const [child, setChild] = useState<Entry[]>([])
  const [parent, setParent] = useState<Entry[]>([])
  const box = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const load = useCallback(() => {
    api.transcript(agentId, undefined, 200, childSession).then((r) => setChild(r.entries)).catch(() => setChild([]))
    if (!sessionId) return
    // ponytail: one page of the parent chat. Older briefs than that stay out until the transcript API can seek by task.
    api.transcript(agentId, undefined, 200, sessionId).then((r) => setParent(r.entries)).catch(() => setParent([]))
  }, [agentId, childSession, sessionId])
  useEvents({
    enabled: useStreamActive(),
    agentId,
    onOpen: load,
    onMessage: (m) => {
      if (m.channel !== 'entry' || m.data.agentId !== agentId) return
      const e = m.data
      if (e.sessionId === childSession) setChild((c) => mergeEntries(c, [e]))
      else if (sessionId && e.sessionId === sessionId && e.body.kind === 'tool_call' && e.body.taskId === worker) setParent((c) => mergeEntries(c, [e]))
    },
  }, [agentId, childSession, sessionId, worker, load])
  const lines = useMemo(() => withResult(subagentThread(worker, parent, child), task), [worker, parent, child, task])
  useLayoutEffect(() => {
    const el = box.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [lines])
  return (
    <section className="pane-section subagent-thread" aria-label={`Conversation: ${task.title}`}>
      <div className="row gap">
        {onBack && <Button type="button" onClick={onBack} variant="ghost" size="sm">{t('Back')}</Button>}
        <h3 className="pane-title grow truncate">{task.title}</h3>
        <span className="cs-status"><span className={`cs-dot ${task.status === 'running' ? 'running' : task.status === 'failed' ? 'failed' : 'ended'}`} aria-hidden="true" /><span className="hint">{STATUS[task.status]}</span></span>
      </div>
      <div
        ref={box} className="subagent-log" role="log" aria-live="polite" aria-label={t('Helper conversation')}
        onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}
      >
        <SubagentLog lines={lines} waiting={task.status === 'running'} />
      </div>
    </section>
  )
}

export function SubagentLog({ lines, waiting }: { lines: ThreadLine[]; waiting?: boolean }) {
  if (lines.length === 0) return <p className="hint">{waiting ? t('Waiting for the first message…') : t('No messages yet.')}</p>
  return (
    <>
      {lines.map((l) => {
        if (l.kind === 'brief') return <div key={l.id} className="sub-brief"><span className="hint">{t('Orchestrator')}</span><div className="pre-wrap">{l.text}</div></div>
        if (l.kind === 'reply') return <div key={l.id} className="sub-reply"><Markdown text={l.text} /></div>
        return (
          <div key={l.id} className={`sub-tool${l.muted ? ' muted' : ''}`}>
            <span>{l.text}</span>
            {l.running && <span className="spinner sm" role="img" aria-label={t('Running')} />}
          </div>
        )
      })}
    </>
  )
}
