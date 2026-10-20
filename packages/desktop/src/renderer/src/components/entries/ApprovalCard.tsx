import type { ApprovalResolution, EntryBody } from '@grokbot/protocol'
import { useEffect, useRef, useState } from 'react'
import { ApiError, api, errText } from '../../api'
import { formatCountdown } from '../../lib/format'
import { Banner, Kbd, useNow } from '../../ui'

type Approval = Extract<EntryBody, { kind: 'approval' }>

const BY = { user: 'you', 'auto-review': 'auto-review', mode: 'your approval settings' } as const

function badgeText(a: Approval, status: Approval['status']): string {
  switch (status) {
    case 'pending': return 'Waiting for you'
    case 'approved': return a.decidedBy === 'user' || !a.decidedBy ? 'Approved by you' : 'Approved'
    case 'denied': return a.decidedBy === 'user' ? 'Denied by you' : 'Denied'
    case 'auto_approved': return 'Auto-approved'
    case 'auto_blocked': return 'Auto-blocked'
    case 'expired': return 'Expired'
  }
}

export function ApprovalCard({ approval }: { approval: Approval }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [rule, setRule] = useState<{ rule?: string } | null>(null)
  const [ruleErr, setRuleErr] = useState<{ info: boolean; text: string } | null>(null)
  const [ruleBusy, setRuleBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const expiring = approval.unattended === true && approval.status === 'pending' && typeof approval.expiresAt === 'number'
  const now = useNow(1000, expiring)
  const remaining = expiring ? approval.expiresAt! - now : Infinity
  // Display only; the server is authoritative.
  const status: Approval['status'] = approval.status === 'pending' && remaining <= 0 ? 'expired' : approval.status
  const pending = status === 'pending'
  const canRule = approval.unattended === true && (pending || status === 'expired')

  useEffect(() => {
    if (approval.status === 'pending') ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [approval.status])

  const resolve = async (r: ApprovalResolution) => {
    if (busy) return
    setBusy(true)
    setErr(null)
    try {
      await api.resolveApproval(approval.approvalId, r)
    } catch (e) {
      setErr(errText(e))
      setBusy(false)
    }
  }

  const makeRule = async () => {
    setRuleBusy(true)
    setRuleErr(null)
    try {
      setRule(await api.makeRule(approval.approvalId) ?? {})
    } catch (e) {
      setRuleErr(e instanceof ApiError && e.notImplemented
        ? { info: true, text: "Making rules from approvals isn't available yet. Update the server to use this." }
        : { info: false, text: errText(e) })
    } finally { setRuleBusy(false) }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!pending) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void resolve('allow-once') }
    else if (e.key === 'Escape') { e.preventDefault(); void resolve('deny') }
  }

  const tone = status === 'pending' ? 'pending' : status === 'approved' || status === 'auto_approved' ? 'ok' : status === 'expired' ? 'muted' : 'bad'
  const reasonLine = [!pending && approval.decidedBy && status !== 'expired' ? `Decided by ${BY[approval.decidedBy]}` : '', approval.reason].filter(Boolean).join(' · ')

  return (
    <div
      ref={ref} className={`approval ${tone}`} tabIndex={0} role="group" aria-label={`Approval: ${approval.title}`}
      onKeyDown={onKeyDown}
    >
      <div className="approval-head">
        <span className="approval-title">{approval.title}</span>
        <span className={`badge ${status}`}>{badgeText(approval, status)}</span>
      </div>
      {approval.summary && <div className="approval-sub">{approval.summary}</div>}
      {approval.detail && <pre className="approval-detail">{approval.detail}</pre>}
      {pending && expiring && (
        <div className="approval-expiry tnum" role="timer">Expires in {formatCountdown(remaining)}</div>
      )}
      {reasonLine && <div className="approval-reason">{reasonLine}</div>}
      {(pending || canRule) && (
        <div className="approval-actions">
          {pending && (
            <>
              <button className="btn primary" disabled={busy} onClick={() => resolve('allow-once')} title="Approve (⌘↵)">
                Approve <Kbd>⌘↵</Kbd>
              </button>
              <button className="btn" disabled={busy} onClick={() => resolve('deny')} title="Deny (Esc)">
                Deny <Kbd>Esc</Kbd>
              </button>
              <button className="btn ghost" disabled={busy} onClick={() => resolve('always')} title="Always allow this kind of action for this Bot">
                Always allow
              </button>
            </>
          )}
          {canRule && !rule && (
            <button className="btn ghost" disabled={ruleBusy} aria-busy={ruleBusy} onClick={makeRule}>Make this a rule</button>
          )}
        </div>
      )}
      {rule && (
        <Banner kind="info">{rule.rule ? <>Rule added: <strong>{rule.rule}</strong></> : 'Rule added.'}</Banner>
      )}
      {ruleErr && <Banner kind={ruleErr.info ? 'info' : 'error'}>{ruleErr.text}</Banner>}
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}
