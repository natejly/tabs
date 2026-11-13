import type { Agent } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { bandStatus, costLine, elapsedText, extOf, firstNew, revertTarget, STATE_LABEL, tokenLine, type FileOutput, type ThreadUsage } from '../lib/workitem'
import { useThreads } from '../lib/threads'
import { costLabel } from '../lib/visibility'
import { Tip, useNow } from '../ui'
import { Icon } from './icons'
import { modelName, useProviders } from './ModelSelect'
import './workitem.css'

const keyOf = (sid: string) => `boathouse.workitem.collapsed:${sid}`
const readCollapsed = (sid: string): boolean => { try { return localStorage.getItem(keyOf(sid)) === '1' } catch { return false } }
const writeCollapsed = (sid: string, v: boolean): void => { try { v ? localStorage.setItem(keyOf(sid), '1') : localStorage.removeItem(keyOf(sid)) } catch { /* private window: it just does not stick */ } }

/**
 * The thread as a work item: its goal, status and cost in one slim band under the tab strip, and the files the Bot made or changed
 * in it as chips with a review state. `tick` changes whenever the transcript does, so the numbers follow the work.
 */
export function WorkItemBand({ agent, sessionId, turnStart, tick }: { agent: Agent; sessionId: string; turnStart?: number; tick: number }) {
  const { openBeside } = useApp()
  const threads = useThreads(agent.id, sessionId)
  const thread = threads?.find((t) => t.id === sessionId)
  const status = bandStatus(thread, agent.status)
  const busy = thread?.state === 'working'
  const now = useNow(5000, busy)
  const providers = useProviders()
  const [collapsed, setCollapsed] = useState(() => readCollapsed(sessionId))
  useEffect(() => setCollapsed(readCollapsed(sessionId)), [sessionId])
  const toggle = () => { writeCollapsed(sessionId, !collapsed); setCollapsed(!collapsed) }

  // ---- data: refetched when the thread changes, its state flips, or the transcript moves ----
  const [usage, setUsage] = useState<ThreadUsage>()
  const [outs, setOuts] = useState<FileOutput[]>([])
  const live = useRef(`${agent.id}:${sessionId}`)
  live.current = `${agent.id}:${sessionId}`
  const load = useCallback(() => {
    const k = live.current, [aid, sid] = [agent.id, sessionId]
    api.threadUsage(sid).then((u) => { if (live.current === k) setUsage(u) }).catch(() => {})
    api.threadOutputs(aid, sid).then((o) => { if (live.current === k) setOuts(o) }).catch(() => {})
  }, [agent.id, sessionId])
  useEffect(() => { setUsage(undefined); setOuts([]) }, [agent.id, sessionId])
  useEffect(() => { const t = setTimeout(load, 350); return () => clearTimeout(t) }, [load, tick, thread?.state])

  // ---- goal ----
  const goal = thread?.goal || thread?.title || ''
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const skip = useRef(false) // Escape: the blur that follows must not save
  const startEdit = () => { setDraft(goal); setEditing(true) }
  useEffect(() => { if (editing) input.current?.select() }, [editing])
  const save = () => {
    if (skip.current) { skip.current = false; return }
    setEditing(false)
    const next = draft.replace(/\s+/g, ' ').trim()
    if (next !== goal) api.patchThread(agent.id, sessionId, { goal: next }).catch(notifyError)
  }

  // ---- cost popover ----
  const [pop, setPop] = useState(false)
  const popRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!pop) return
    const down = (e: MouseEvent) => { if (!popRef.current?.contains(e.target as Node)) setPop(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setPop(false) }
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [pop])
  const label = (id: string) => (providers.list && modelName(providers.list)(id.includes(':') ? id : `anthropic:${id}`)) || id.slice(id.indexOf(':') + 1)
  const model = label(usage?.models[0]?.model ?? agent.model)

  // ---- outputs ----
  const open = (o: FileOutput) => openBeside({ type: 'file', id: o.id, title: o.name, version: o.version, kind: /\.md$/i.test(o.name) ? 'md' : o.kind }, agent.id)
  const run = (p: Promise<unknown>) => p.then(load).catch(notifyError)
  const review = (o: FileOutput) => run(api.markFileReviewed(o.id, o.botVersion))
  const revert = (o: FileOutput) => { const t = revertTarget(o); if (t) void run(api.restoreFile(o.id, t.version)) }
  const next = firstNew(outs)

  if (!thread) return null
  const pill = <span className={`wi-pill ${status.kind}`} role="status"><span className="wi-dot" aria-hidden="true" />{status.label}{busy && turnStart !== undefined && elapsedText(now - turnStart) ? ` · ${elapsedText(now - turnStart)}` : ''}</span>
  if (collapsed) return (
    <div className="wi-band collapsed" role="region" aria-label="Thread work item">
      <button className="wi-chev" aria-label="Expand work item" aria-expanded={false} onClick={toggle}><Icon name="chevron" size={14} /></button>
      <span className="wi-goal-text truncate">{goal || 'No goal yet'}</span>
      {pill}
    </div>
  )
  return (
    <div className="wi-band" role="region" aria-label="Thread work item">
      <div className="wi-head">
        <div className="wi-goal">
          <span className="wi-cap">Goal</span>
          {editing
            ? <input ref={input} className="wi-goal-input" aria-label="Thread goal" value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} onBlur={save}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); input.current?.blur() } else if (e.key === 'Escape') { skip.current = true; setEditing(false) } }} />
            : <button className="wi-goal-btn" aria-label={`Thread goal: ${goal || 'none'}. Edit`} onClick={startEdit}><span className="truncate">{goal || 'Set a goal'}</span><Icon name="edit" size={12} /></button>}
        </div>
        {pill}
        <div className="wi-cost-wrap" ref={popRef}>
          <button className="wi-cost" aria-haspopup="dialog" aria-expanded={pop} onClick={() => setPop(!pop)}><span className="truncate">{costLine(model, usage)}</span><span className={pop ? 'wi-flip' : ''}><Icon name="chevron" size={12} /></span></button>
          {pop && (
            <div className="wi-pop" role="dialog" aria-label="Thread usage">
              <div className="wi-pop-cap">This thread so far</div>
              <dl>
                <dt>Model</dt><dd>{model}</dd>
                <dt>Cost</dt><dd>{usage && usage.calls ? costLabel(usage.usd, usage.priced, usage.unpriced) : '—'}</dd>
                <dt>Tokens</dt><dd>{usage && usage.calls ? tokenLine(usage) : '—'}</dd>
                <dt>Model calls</dt><dd>{usage?.calls ?? 0}</dd>
                <dt>Tool calls</dt><dd>{usage?.toolCalls ?? 0}</dd>
              </dl>
            </div>
          )}
        </div>
        <Tip label="Collapse"><button className="wi-chev" aria-label="Collapse work item" aria-expanded onClick={toggle}><span className="wi-flip"><Icon name="chevron" size={14} /></span></button></Tip>
      </div>
      {outs.length > 0 && (
        <div className="wi-outs" role="group" aria-label="Outputs">
          <div className="wi-outs-head">
            <span className="wi-cap">Outputs</span><span className="wi-count">{outs.length}</span>
            <span className="spacer" />
            <button className={`wi-all${next ? ' on' : ''}`} disabled={!next} onClick={() => next && open(next)}>{next ? 'Review all' : 'All reviewed'}</button>
          </div>
          <div className="wi-chips">
            {outs.map((o) => {
              const rt = revertTarget(o)
              return (
                <div key={o.id} className={`wi-chip ${o.state}`} data-state={o.state}>
                  <button className="wi-chip-main" aria-label={`Open ${o.name}, ${STATE_LABEL[o.state]}`} onClick={() => open(o)}>
                    <span className="wi-ext">{extOf(o.name)}</span>
                    <span className="wi-chip-text"><span className="wi-chip-name">{o.name}</span><span className="wi-chip-sub">{o.created ? 'Created' : 'Edited'} · v{o.botVersion}</span></span>
                    <span className={`wi-st ${o.state}`}>{STATE_LABEL[o.state]}</span>
                  </button>
                  <span className="wi-qa">
                    <Tip label={o.state === 'reviewed' ? 'Reviewed' : 'Mark reviewed'} side="top"><button className="wi-qb" aria-label={`Mark ${o.name} reviewed`} disabled={o.state === 'reviewed'} onClick={() => review(o)}><Icon name="check" size={13} /></button></Tip>
                    {rt && <Tip label={rt.label === 'Revert' ? `Revert to before ${agent.name} changed it` : `Put ${agent.name}'s version back`} side="top"><button className="wi-qb" aria-label={`${rt.label} ${o.name}`} onClick={() => revert(o)}><Icon name="reply" size={13} /></button></Tip>}
                    <Tip label="Open" side="top"><button className="wi-qb" aria-label={`Open ${o.name} beside the chat`} onClick={() => open(o)}><Icon name="expand" size={13} /></button></Tip>
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
