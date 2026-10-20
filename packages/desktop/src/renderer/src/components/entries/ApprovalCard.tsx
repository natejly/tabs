import type { ApprovalResolution, EntryBody } from '@grokbot/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'

type Approval = Extract<EntryBody, { kind: 'approval' }>

const DECIDED: Record<Approval['status'], string> = {
  pending: 'Waiting for your approval',
  approved: 'Approved',
  denied: 'Denied',
  auto_approved: 'Auto-approved',
  auto_blocked: 'Auto-blocked',
  expired: 'Expired',
}
const BY = { user: 'by you', 'auto-review': 'by auto-review', mode: 'by approval settings' } as const

export function ApprovalCard({ approval }: { approval: Approval }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const pending = approval.status === 'pending'

  const resolve = async (r: ApprovalResolution) => {
    setBusy(true)
    setErr(null)
    try {
      await api.resolveApproval(approval.approvalId, r)
    } catch (e) {
      setErr(errText(e))
      setBusy(false)
    }
  }

  return (
    <div className={`card approval ${approval.status}`} role={pending ? 'group' : undefined} aria-label={approval.title}>
      <div className="card-head">
        <span className="card-label">{approval.title}</span>
        <span className={`badge ${approval.status}`}>
          {DECIDED[approval.status]}
          {!pending && approval.decidedBy ? ` ${BY[approval.decidedBy]}` : ''}
        </span>
      </div>
      <div className="approval-summary">{approval.summary}</div>
      {approval.detail && <pre className="output">{approval.detail}</pre>}
      {approval.reason && <div className="reason">Reason: {approval.reason}</div>}
      {pending && (
        <div className="row gap">
          <button className="btn primary" disabled={busy} onClick={() => resolve('allow-once')}>Approve</button>
          <button className="btn" disabled={busy} onClick={() => resolve('deny')}>Deny</button>
          <button className="btn" disabled={busy} onClick={() => resolve('always')} title="Always allow this kind of action for this Bot">
            Always allow
          </button>
        </div>
      )}
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}
