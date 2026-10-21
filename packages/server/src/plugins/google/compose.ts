import type { Review } from '../../approvals.js'
import type { Ctx } from '../../ctx.js'
import type { Target } from '../../tools/types.js'
import { HttpError } from '../../util.js'
import { pickConnected } from './accounts.js'
import { accounts, type Account, refOf } from './client.js'
import { optRecipients, recipients } from './mail.js'
import { DRAFT_MAX } from './widgets.js'

const SUBJECT_MAX = 300
const csv = (a: string[]): string => a.join(', ')

/**
 * The approval preview of gmail_send / gmail_draft: the shared composer, filled from the Bot's input. `accounts` are the From choices the OWNER
 * may use (every connected, signed-in account, not just the Bot's list); `edit` re-validates what the owner changed like model input, except that
 * From may name any of those accounts (the loop then runs the call with `trusted.edited` containing 'account').
 */
export async function mailReview(ctx: Ctx, _t: Target, input: Record<string, unknown>, a: Account, kind: 'send' | 'draft', thread: (id: string) => Promise<{ quoted?: string; attachments?: { name: string; size: number }[] }>): Promise<Review | undefined> {
  let to: string[], cc: string[], bcc: string[]
  try { to = recipients(input.to); cc = optRecipients(input.cc, 'cc'); bcc = optRecipients(input.bcc, 'bcc') } catch { return undefined } // the call itself will fail; nothing to edit
  const threadId = typeof input.threadId === 'string' && input.threadId.trim() ? input.threadId : undefined
  const ctxData = threadId ? await thread(threadId) : {}
  return {
    type: 'google.compose',
    data: {
      kind, from: refOf(a),
      accounts: accounts(ctx).list().filter((x) => !x.invalid).map(refOf),
      to, cc, bcc, subject: String(input.subject ?? ''), body: String(input.body ?? '').slice(0, DRAFT_MAX),
      ...ctxData,
    },
    edit: (edits) => validateMailEdits(ctx, input, edits),
  }
}

/** Owner edits -> the tool input that runs. Only the composer's fields; unknown ones, bad addresses and unknown accounts are refused (400). */
export function validateMailEdits(ctx: Ctx, input: Record<string, unknown>, edits: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...input }
  const bad = (m: string): never => { throw new HttpError(400, m) }
  const addrs = (k: 'to' | 'cc' | 'bcc', v: unknown): void => {
    const s = Array.isArray(v) && v.every((x) => typeof x === 'string') ? csv(v as string[]) : typeof v === 'string' ? v : bad(`"${k}" must be email addresses`)
    try {
      if (k === 'to') out.to = csv(recipients(s))
      else { const l = optRecipients(s, k); if (l.length) out[k] = csv(l); else delete out[k] }
    } catch (e) { bad(e instanceof Error ? e.message : `Bad "${k}"`) }
  }
  for (const [k, v] of Object.entries(edits)) {
    switch (k) {
      case 'to': case 'cc': case 'bcc': addrs(k, v); break
      case 'subject':
        if (typeof v !== 'string' || v.length > SUBJECT_MAX) bad(`The subject must be text of at most ${SUBJECT_MAX} characters`)
        out.subject = v; break
      case 'body':
        if (typeof v !== 'string' || v.length > DRAFT_MAX) bad(`The body must be text of at most ${DRAFT_MAX} characters`)
        out.body = v; break
      case 'account':
        if (typeof v !== 'string') bad('Pick one of your Google accounts')
        try { out.account = pickConnected(ctx, v).email } catch (e) { bad(e instanceof Error ? e.message : 'Unknown account') }
        break
      default: bad(`"${k}" can't be edited`)
    }
  }
  return out
}
