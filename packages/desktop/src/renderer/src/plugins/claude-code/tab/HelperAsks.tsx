import type { CodeSession } from '@boathouse/protocol'
import { codeApi } from '../api'
import { usePoll } from '../../coding/hooks'
import { detailsApi } from './viewApi'
import { InlineApproval, LivePlan } from './InlineAsk'
import { planAskId } from './model'
import { QuestionCard } from './QuestionCard'
import { openSession } from './Handoff'
import { Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'

/** What this session's helpers are waiting on, answered here: each card is the helper's own (its gate id, its question), so only the owner's click answers it. */
export function HelperAsks({ s }: { s: CodeSession }) {
  const { data } = usePoll(() => detailsApi.lineage(s.id).catch(() => []), 3000, s.id)
  const waiting = (data ?? []).filter((h) => h.relation === 'Helper' && h.id && h.phase === 'needs_you')
  return <>{waiting.map((h) => <HelperAsk key={h.id} id={h.id!} title={h.title} />)}</>
}

function HelperAsk({ id, title }: { id: string; title: string }) {
  const run = usePoll(() => codeApi.session(id), 3000, id)
  const h = run.data
  const w = h?.waiting
  if (!h || !w) return null
  const plan = planAskId(h)
  const done = () => void run.reload()
  return (
    <div className="ct-ask ct-helper-ask" data-testid="ct-helper-ask">
      <div className="ct-needs"><strong>{t('Helper needs you')}</strong><span className="truncate">{title}</span><Button size="sm" variant="ghost" onClick={() => openSession(h.id, h.agentId, h.title)}>{t('Open')}</Button></div>
      {plan ? <LivePlan s={h} askId={plan} onDone={done} />
        : w.kind === 'approval' && w.approvalId ? <InlineApproval s={h} />
        : (w.kind === 'question' || w.kind === 'resume') && w.entryId ? <QuestionCard sessionId={h.id} entryId={w.entryId} onDone={done} />
        : null}
    </div>
  )
}
