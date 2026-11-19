import type { CodeSession } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../../api'
import { Banner, Button } from '../../../ui'
import { Chip } from '../../../widgets/kit'
import { tabApi } from './api'
import { capped, visible } from './clean'
import type { PlanRow } from './model'
import { PlainMarkdown } from './PlainMarkdown'
import './plan.css'

const LABEL: Record<PlanRow['status'], { text: string; tone?: 'ok' | 'bad' | 'warn' | 'info' }> = {
  pending: { text: 'Needs you', tone: 'warn' }, proposed: { text: 'Proposed', tone: 'warn' }, accepted: { text: 'Accepted', tone: 'ok' },
  rejected: { text: 'Rejected', tone: 'bad' }, answered: { text: 'Answered' }, shown: { text: 'Plan' },
}
const LONG = 1400

/**
 * A proposed plan (T3's ProposedPlanCard): the plan as plain Markdown (no links, images or fetches; hidden and bidi characters shown as marks), collapsed to a
 * fixed height with a fade, and Accept / Edit / Reject under it while it can still be answered. A Claude plan is a waiting ask (`askId`): the answer names it.
 * Any other plan (Codex) is answered with a message to the session. Only the owner answers.
 */
export function PlanCard({ s, row, text, askId, onDone }: { s: CodeSession; row?: PlanRow; text: string; askId?: string; onDone(): void }) {
  const status: PlanRow['status'] = askId ? 'pending' : row?.status ?? 'shown'
  const open = status === 'pending' || status === 'proposed'
  const [full, setFull] = useState(false)
  const [mode, setMode] = useState<'read' | 'edit' | 'reject'>('read')
  const [draft, setDraft] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const canAnswer = open // the owner always answers, in the tab or in chat; a Bot never answers its own session's plan
  const shown = visible(capped(text))
  const long = shown.length >= LONG
  const answer = async (decision: 'accept' | 'reject', plan?: string) => {
    setBusy(true); setErr(null)
    try { await tabApi.plan(s.id, { decision, ...(askId ? { approvalId: askId } : {}), ...(plan !== undefined ? { plan } : {}), ...(decision === 'reject' && reason.trim() ? { reason: reason.trim() } : {}) }); setMode('read'); onDone() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const lab = LABEL[status]
  return (
    <section className={`ct-plan ${status}`} data-testid="ct-plan" data-status={status} aria-label="Proposed plan">
      <header className="ct-plan-head">
        <strong className="truncate">Plan</strong>
        <Chip tone={lab.tone}>{lab.text}</Chip>
      </header>
      {mode === 'edit' ? (
        <textarea className="ct-plan-edit" aria-label="Edit the plan" value={draft} maxLength={20_000} onChange={(e) => setDraft(e.target.value)} />
      ) : (
        <div className={`ct-plan-body ct-text${full || !long ? ' full' : ''}`}>
          <PlainMarkdown text={shown || '_The plan is empty._'} />
          {!full && long && <div className="ct-plan-fade" aria-hidden="true" />}
        </div>
      )}
      {mode === 'read' && long && <div className="ct-plan-more"><Button size="sm" variant="ghost" aria-expanded={full} onClick={() => setFull(!full)}>{full ? 'Collapse plan' : 'Expand plan'}</Button></div>}
      {mode === 'reject' && <input className="ct-plan-reason" aria-label="Why reject the plan (optional)" placeholder="Why? (optional)" maxLength={500} value={reason} autoFocus onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void answer('reject') } }} />}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {canAnswer && (
        <div className="ct-plan-actions">
          {mode === 'read' && <>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void answer('accept')}>Accept</Button>
            <Button size="sm" disabled={busy} onClick={() => { setDraft(shown); setMode('edit') }}>Edit</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode('reject')}>Reject</Button>
          </>}
          {mode === 'edit' && <>
            <Button size="sm" variant="primary" disabled={busy || !draft.trim()} onClick={() => void answer('accept', draft)}>Accept edited plan</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode('read')}>Cancel</Button>
          </>}
          {mode === 'reject' && <>
            <Button size="sm" variant="danger" disabled={busy} onClick={() => void answer('reject')}>Reject plan</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode('read')}>Cancel</Button>
          </>}
        </div>
      )}
    </section>
  )
}
