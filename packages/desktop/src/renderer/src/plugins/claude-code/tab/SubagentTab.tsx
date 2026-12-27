import { useEffect, useMemo, useRef, useState } from 'react'
import type { CodeEvent, CodeSession } from '@boathouse/protocol'
import { EmptyState, Spinner } from '../../../ui'
import { tabApi } from './api'
import { buildGroups, buildTimeline } from './timeline'
import { reportedModels } from './model'
import { findAgent } from './subagentRef'
import { AgentAvatar, SubagentModel, SubagentReply } from './WorkRows'
import { Rows } from './Transcript'
import { t } from '../../../../../shared/i18n'

/** One subagent's timeline as a read-only tab: its task, every step it took and its result. You message the parent, not the child. */
export function SubagentTab({ session, toolId }: { session: CodeSession; toolId: string }) {
  const [events, setEvents] = useState<CodeEvent[]>([])
  const [loaded, setLoaded] = useState(false)
  const after = useRef(0)
  const live = session.live && (session.state === 'running' || session.state === 'waiting')
  useEffect(() => {
    let dead = false
    const pull = async () => {
      try {
        for (;;) { const b = await tabApi.events(session.id, after.current); if (dead || !b.length) break; after.current = b[b.length - 1]!.seq; setEvents((e) => [...e, ...b]); if (b.length < 500) break }
      } catch { /* the next poll retries */ }
      if (!dead) setLoaded(true)
    }
    void pull()
    const t = setInterval(() => void pull(), live ? 1500 : 5000)
    return () => { dead = true; clearInterval(t) }
  }, [session.id, live])
  const items = useMemo(() => buildTimeline(events, { engine: session.engine, live, open: session.live }), [events, session.engine, live, session.live])
  const w = useMemo(() => findAgent(items, toolId), [items, toolId])
  const known = useMemo(() => [...reportedModels(events).values()], [events])
  if (!w) return <div className="stage-panel">{loaded ? <EmptyState title={t('This subagent is not in the session\'s log')} /> : <Spinner label={t('Loading…')} />}</div>
  const prompt = typeof w.input?.prompt === 'string' ? w.input.prompt : undefined
  return (
    <div className="tl-subtab-wrap" data-testid="code-view-subagent">
      <div className="tl-subtab">
        <div className="tl-subtab-head">
          <AgentAvatar w={w} engine={session.engine} />
          <span className="tl-agent-title truncate">{w.label}</span>
          <SubagentModel w={w} inherited={session.model} engine={session.engine} known={known} catalog={session.caps?.models} />
        </div>
        {prompt && <div className="tl-subtab-prompt"><SubagentReply text={prompt} /></div>}
        <Rows items={buildGroups(w.children ?? [])} session={session} sessionId={session.id} live={live} onPlanDone={() => {}} known={known} />
        {w.output && w.status !== 'running' && <SubagentReply text={w.output} testid="subagent-result" />}
        <p className="tl-subtab-text">{t('Read-only. Message the main session to steer this agent.')}</p>
      </div>
    </div>
  )
}
