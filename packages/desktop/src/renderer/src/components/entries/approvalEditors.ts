import type { ApprovalResolution, EntryBody } from '@grokbot/protocol'
import type { ComponentType } from 'react'
import { req } from '../../api'
import { GoogleMailApproval, isMailApproval } from '../../widgets/google/approvalEditor'

export type Approval = Extract<EntryBody, { kind: 'approval' }>
export interface ApprovalEditorProps {
  approval: Approval
  busy: boolean
  canAlways: boolean
  /** Resolve the approval; `editedInput` is the whole edited tool input (omit when nothing changed). */
  resolve(r: ApprovalResolution, editedInput?: Record<string, unknown>): void
  error: string | null
}

/**
 * Per-app approval editors, keyed by plugin id (like appViews). A pending, editable approval that an app's `matches` accepts shows that editor
 * instead of the raw tool input; every other approval stays the generic card. Approvals carry no plugin id, so each app recognises its own by shape.
 */
export const approvalEditors: Record<string, { matches(a: Approval): boolean; Editor: ComponentType<ApprovalEditorProps> }> = {
  google: { matches: isMailApproval, Editor: GoogleMailApproval },
}
export const editorFor = (a: Approval) => Object.values(approvalEditors).find((e) => e.matches(a))?.Editor

/** The ONE place the renderer uses the server's approve-with-edits call (whole new tool input; the server re-validates and may answer 400, leaving the approval pending). Swap here if the mechanism changes. */
export const approveWithEdits = (approvalId: string, input: Record<string, unknown>) =>
  req<unknown>('POST', `/api/approvals/${approvalId}/resolve`, { resolution: 'allow-once', editedInput: input })
