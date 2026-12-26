import type { Agent } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { backgroundClick } from '../lib/openClick'
import { notifyError, useApp } from '../context'
import { bandStatus, elapsedText, extOf, firstNew, revertTarget, STATE_LABEL, tokenLine, type FileOutput, type ThreadUsage } from '../lib/workitem'
import { useThreads } from '../lib/threads'
import { costLabel } from '../lib/visibility'
import { Popover, Tip, useNow } from '../ui'
import { Icon } from './icons'
import { modelName, useProviders } from './ModelSelect'
import { t } from '../../../shared/i18n'
import './workitem.css'

/**
 * "This thread" at the top of the ⌘I details pane: the thread's status and cost, and the files the Bot made or changed
 * in it as chips with a review state. `tick` changes whenever the transcript does, so the numbers follow the work.
 */
export function ThreadSection({ agent, sessionId, turnStart, tick, bare }: { agent: Agent; sessionId: string; turnStart?: number; tick: number; /** No heading: it sits right under the Bot's name. */ bare?: boolean }) {
  const { openTab } = useApp()
  const threads = useThreads(agent.id, sessionId)
  const thread = threads?.find((t) => t.id === sessionId)
  const status = bandStatus(thread, agent.status)
  const busy = thread?.state === 'working'
  const now = useNow(5000, busy)
  const providers = useProviders()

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

  // ---- cost popover ----
  const [pop, setPop] = useState(false)
  const popRef = useRef<HTMLButtonElement>(null)
  const label = (id: string) => (providers.list && modelName(providers.list)(id.includes(':') ? id : `anthropic:${id}`)) || id.slice(id.indexOf(':') + 1)
  const model = label(usage?.models[0]?.model ?? agent.model)

  // ---- outputs ----
  const open = (o: FileOutput, background?: boolean) => openTab({ type: 'file', id: o.id, title: o.name, version: o.version, kind: /\.md$/i.test(o.name) ? 'md' : o.kind }, agent.id, background ? { focus: false } : undefined)
  const run = (p: Promise<unknown>) => p.then(load).catch(notifyError)
  const review = (o: FileOutput) => run(api.markFileReviewed(o.id, o.botVersion))
  const revert = (o: FileOutput) => { const t = revertTarget(o); if (t) void run(api.restoreFile(o.id, t.version)) }
  const next = firstNew(outs)

  if (!thread) return null
  const pill = <span className={`wi-pill ${status.kind}`} role="status"><span className="wi-dot" aria-hidden="true" />{status.label}{busy && turnStart !== undefined && elapsedText(now - turnStart) ? ` · ${elapsedText(now - turnStart)}` : ''}</span>
  return (
    <section className="pane-section wi-sec" aria-label={t('This thread')}>
      {!bare && <h3 className="pane-title">{t('This thread')}</h3>}
      <div className="wi-head">
        {pill}
        <div className="wi-cost-wrap" style={model || (usage && usage.calls > 0) ? undefined : { display: 'none' }} /* no model name and no calls: the button would be a bare chevron */>
          <button ref={popRef} className="wi-cost" aria-label={model ? `Model and cost: ${model}` : t('Model and cost')} aria-haspopup="dialog" aria-expanded={pop} onClick={() => setPop(!pop)}><span className="truncate">{model}</span>{usage && usage.calls > 0 && <span className="wi-cost-amt">· {costLabel(usage.usd, usage.priced, usage.unpriced)}</span>}<span className={pop ? 'wi-flip' : ''}><Icon name="chevron" size={12} /></span></button>
          {pop && (
            <Popover anchor={popRef} onClose={() => setPop(false)} side="bottom" align="start" label={t('Thread usage')} className="wi-pop">
              <div className="wi-pop-cap">{t('This thread so far')}</div>
              <dl>
                <dt>{t('Model')}</dt><dd>{model}</dd>
                <dt>{t('Cost')}</dt><dd>{usage && usage.calls ? costLabel(usage.usd, usage.priced, usage.unpriced) : '—'}</dd>
                <dt>{t('Tokens')}</dt><dd>{usage && usage.calls ? tokenLine(usage) : '—'}</dd>
                <dt>{t('Model calls')}</dt><dd>{usage?.calls ?? 0}</dd>
                <dt>{t('Tool calls')}</dt><dd>{usage?.toolCalls ?? 0}</dd>
              </dl>
            </Popover>
          )}
        </div>
      </div>
      {outs.length > 0 && (
        <div className="wi-outs" role="group" aria-label={t('Outputs')}>
          <div className="wi-outs-head">
            <span className="wi-cap">{t('Outputs')}</span><span className="wi-count">{outs.length}</span>
            <button className={`wi-all${next ? ' on' : ''}`} disabled={!next} onClick={() => next && open(next)}>{next ? t('Review all') : t('All reviewed')}</button>
          </div>
          <div className="wi-chips">
            {outs.map((o) => {
              const rt = revertTarget(o)
              return (
                <div key={o.id} className={`wi-chip ${o.state}`} data-state={o.state}>
                  <button className="wi-chip-main" aria-label={`Open ${o.name}, ${STATE_LABEL[o.state]}`} onClick={(e) => open(o, backgroundClick(e))} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); open(o, true) } }}>
                    <span className="wi-ext">{extOf(o.name)}</span>
                    <span className="wi-chip-text"><span className="wi-chip-name">{o.name}</span><span className="wi-chip-sub">{o.created ? t('Created') : t('Edited')} · v{o.botVersion}</span></span>
                    <span className={`wi-st ${o.state}`}>{STATE_LABEL[o.state]}</span>
                  </button>
                  <span className="wi-qa">
                    <Tip label={o.state === 'reviewed' ? t('Reviewed') : t('Mark reviewed')} side="top"><button className="wi-qb" aria-label={`Mark ${o.name} reviewed`} disabled={o.state === 'reviewed'} onClick={() => review(o)}><Icon name="check" size={13} /></button></Tip>
                    {rt && <Tip label={rt.label === 'Revert' ? `Revert to before ${agent.name} changed it` : `Put ${agent.name}'s version back`} side="top"><button className="wi-qb" aria-label={`${rt.label} ${o.name}`} onClick={() => revert(o)}><Icon name="reply" size={13} /></button></Tip>}
                    <Tip label={t('Open in new tab')} side="top"><button className="wi-qb" aria-label={`Open ${o.name} in a new tab`} onClick={(e) => open(o, backgroundClick(e))}><Icon name="expand" size={13} /></button></Tip>
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
