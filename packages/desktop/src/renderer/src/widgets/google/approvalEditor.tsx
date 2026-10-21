import { EmailComposer } from '../../components/composer/EmailComposer'
import type { Approval, ApprovalEditorProps } from '../../components/entries/approvalEditors'
import { editedInputOf, fromInDetail, fromToolInput } from '../../lib/composer'

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** gmail_send / gmail_draft: an editable approval whose input is a mail (to, subject, body) with their summary wording. */
export const isMailApproval = (a: Approval): boolean =>
  a.editable === true && isRec(a.input) && typeof a.input.to === 'string' && typeof a.input.subject === 'string' && typeof a.input.body === 'string' && /^(Email |Draft email to )/.test(a.summary)

/** The approval card body for an email: the composer edits the pending input in place. */
export function GoogleMailApproval({ approval, busy, canAlways, resolve, error }: ApprovalEditorProps) {
  const input = approval.input as Record<string, unknown>
  const sends = approval.summary.startsWith('Email ')
  return (
    <EmailComposer
      initial={fromToolInput(input, fromInDetail(approval.detail))}
      error={error}
      primary={{
        label: sends ? 'Approve & send' : 'Approve', busy,
        onClick: (s, ctx) => resolve('allow-once', editedInputOf(input, ctx.initial, s, ctx.initial.account)),
      }}
      extra={<>
        <button type="button" className="btn" disabled={busy} onClick={() => resolve('deny')}>Deny</button>
        {canAlways && <button type="button" className="btn ghost" disabled={busy} onClick={() => resolve('always')} title="Always allow for this Bot">Always allow</button>}
      </>}
    />
  )
}
