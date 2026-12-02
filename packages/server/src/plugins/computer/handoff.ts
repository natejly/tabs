import { str, type ToolDef } from '../../tools/types.js'
import { controlFor } from './control.js'
import { push } from '../notify/push.js'

export const HANDOFF_REASONS = ['login', '2fa', 'captcha', 'payment', 'help'] as const
export type HandoffReason = (typeof HANDOFF_REASONS)[number]

/** Tests swap this. The real one is ntfy. */
export const notify = { send: push }

const REASON = new Set<string>(HANDOFF_REASONS)

export const handoffTool: ToolDef = {
  name: 'request_handoff',
  description:
    'Ask the owner to take your screen when you are stuck on a login, a verification code, a captcha, a payment, or anything else only they can do. ' +
    'You pause until they hand the screen back or cancel. Do not type passwords or payment details yourself; ask instead.',
  properties: {
    reason: { type: 'string', enum: [...HANDOFF_REASONS], description: 'Why you are handing over' },
    message: { type: 'string', description: 'What you need them to do, in one or two sentences' },
  },
  required: ['reason', 'message'],
  noDeadline: true, // waits for the owner
  summary: (i) => `Ask the owner to take the screen (${String(i.reason ?? 'help')})`,
  async run(i, c) {
    const reason = String(i.reason ?? '')
    if (!REASON.has(reason)) throw new Error('reason must be login, 2fa, captcha, payment or help')
    const message = str(i.message, 'message').trim().slice(0, 500)
    if (!message) throw new Error('"message" must be a string')
    const id = c.t.agent.id
    const ctl = controlFor(c.ctx)
    if (ctl.handoffPending(id)) return 'The owner has already been asked to take the screen. Wait for them.'
    // No card means nobody can see the request (quiet routine run, no owner view): do not pause, the routine would wait for nothing.
    const card = c.widget('computer.handoff', { agentId: id, reason, message }, `Needs you on the screen: ${message}`)
    if (!card) return 'No owner view here, so the screen cannot be handed over now. Continue without them, or report that this step needs the owner.'
    c.ctx.audit.log('display_handoff', id, { agentId: id, reason, outcome: 'asked', messageChars: message.length })
    void (async () => {
      // Text-only for every reason: the screen can show anything and ntfy.sh is a third party (E25).
      await notify.send(c.ctx, id, {
        title: 'Tabs needs you',
        message: message.slice(0, 180),
        urgent: reason === 'login' || reason === '2fa' || reason === 'payment',
        click: `boathouse://screen/${id}`,
      })
    })().catch(() => {})
    const result = await ctl.waitHandoff(id, c.signal)
    const noteChars = result.kind === 'handback' && result.note ? result.note.length : 0
    c.ctx.audit.log('display_handoff', id, { agentId: id, reason, outcome: result.kind, ...(noteChars ? { noteChars } : {}) })
    c.ctx.tx.update(card, { state: 'done' }) // every outcome: an active card keeps the desktop widget polling screenshots
    if (result.kind === 'timeout') {
      return 'The owner did not answer in 30 minutes. Continue without them, or report that this step needs the owner.'
    }
    if (result.kind === 'cancel') return 'The owner cancelled. Continue without them, or ask again if you are still stuck.'
    return result.note
      ? `The owner handed the screen back. Their note: ${result.note} Take a fresh screenshot before you act.`
      : 'The owner handed the screen back. Take a fresh screenshot before you act.'
  },
}
