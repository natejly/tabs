import type { CodeSession } from '@boathouse/protocol'
import { ApprovalCard } from '../../../components/entries/ApprovalCard'
import { registerPeerApproval } from '../../../lib/peerApprovals'
import { usePoll } from '../../coding/hooks'
import { t } from '../../../../../shared/i18n'
import { t as tr } from '../../../../../shared/i18n'
import { tabApi } from './api'
import { approvalView } from './model'
import { PlanCard } from './PlanCard'

/** The session's pending approval as the shared approval card: the gate's own entry (full command, truncation marker), same approvalId as the chat card, so the first answer wins. */
export function InlineApproval({ s }: { s: CodeSession }) {
  const w = s.waiting!
  const { data } = usePoll(() => tabApi.approval(s.id), 2000, w.approvalId)
  if (!data || data.approvalId !== w.approvalId) return <p className="hint">{t('Loading the request…')}</p>
  if (s.peer) registerPeerApproval(w.approvalId, s.peer.id) // another server owns this session: the answer goes there
  const { open: _here, context: _title, ...card } = approvalView(data) // the card lives in its own session: no "Open session" link back to it, no repeat of its title
  return <ApprovalCard key={w.approvalId} approval={card} agentId={s.agentId} fullPreview />
}

/** The plan the session waits on, answered here (Accept, Edit, Reject): the full text comes from the plan event, else from the gate's own card. */
export function LivePlan({ s, askId, text, onDone }: { s: CodeSession; askId: string; text?: string; onDone(): void }) {
  const { data } = usePoll(() => (text ? Promise.resolve(null) : tabApi.approval(s.id)), 2000, askId)
  const t = text ?? data?.command ?? data?.detail
  if (t === undefined) return <p className="hint">{tr('Loading the plan…')}</p>
  return <PlanCard key={askId} s={s} text={t} askId={askId} onDone={onDone} />
}
