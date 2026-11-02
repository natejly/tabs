import { str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { controlFor } from './control.js'
import { sandboxFor } from './sandbox.js'
import { push } from '../notify/push.js'

export const HANDOFF_REASONS = ['login', '2fa', 'captcha', 'payment', 'help'] as const
export type HandoffReason = (typeof HANDOFF_REASONS)[number]

/** Tests swap this. The real one is ntfy. */
export const notify = { send: push }

/** A small screenshot for the push, or undefined when the screen is off, slow or broken. */
async function snapshot(ctx: ToolCtx['ctx'], id: string): Promise<Buffer | undefined> {
  try {
    const d = sandboxFor(ctx, id).display
    if (!d || (await d.status(id)) !== 'ready') return undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const s = await Promise.race([d.screenshot(id, { maxWidth: 480 }), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('timeout')), 4000) })]).finally(() => clearTimeout(timer))
    return s.jpegBase64 ? Buffer.from(s.jpegBase64, 'base64') : undefined
  } catch { return undefined }
}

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
      // Text-only for payment, login and 2fa: card details, passwords and codes may be on screen and ntfy.sh is a third party.
      const image = reason === 'payment' || reason === 'login' || reason === '2fa' ? undefined : await snapshot(c.ctx, id)
      await notify.send(c.ctx, id, {
        title: 'Boathouse needs you',
        message: message.slice(0, 180),
        urgent: reason === 'login' || reason === '2fa' || reason === 'payment',
        click: `boathouse://screen/${id}`,
        ...(image ? { image } : {}),
      })
    })().catch(() => {})
    const result = await ctl.waitHandoff(id, c.signal)
    const noteChars = result.kind === 'handback' && result.note ? result.note.length : 0
    c.ctx.audit.log('display_handoff', id, { agentId: id, reason, outcome: result.kind, ...(noteChars ? { noteChars } : {}) })
    if (result.kind === 'timeout') {
      c.ctx.tx.update(card, { state: 'done' })
      return 'The owner did not answer in 30 minutes. Continue without them, or report that this step needs the owner.'
    }
    if (result.kind === 'cancel') return 'The owner cancelled. Continue without them, or ask again if you are still stuck.'
    return result.note
      ? `The owner handed the screen back. Their note: ${result.note} Take a fresh screenshot before you act.`
      : 'The owner handed the screen back. Take a fresh screenshot before you act.'
  },
}
