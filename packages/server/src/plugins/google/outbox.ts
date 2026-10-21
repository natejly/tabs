import type { InboxPublish } from '@grokbot/protocol'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import type { ToolCtx } from '../../tools/types.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { g } from './client.js'
import { rfc822 } from './mail.js'

export const HOLD_MS = 90_000
const TICK_MS = 5_000
export const STALE_MS = 600_000
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'

export interface Held {
  id: string
  /** Coll agent_id column: the Bot that queued it. */
  agentId: string
  tAgentId: string
  entryId: string
  to: string[]
  subject: string
  body: string
  threadId?: string
  dueAt: number
  status: 'held' | 'sending' | 'sent' | 'cancelled' | 'failed' | 'stale'
}
export const outbox = (ctx: Ctx) => ctx.store<Held>('google_outbox')

const setStatus = (ctx: Ctx, h: Held, status: Held['status'], error?: string): void => {
  outbox(ctx).put({ ...h, status })
  if (status !== 'held') ctx.inbox.retract(`held:${h.id}`)
  ctx.tx.update(h.entryId, { status: status === 'sending' ? 'held' : status, ...(error ? { error: error.slice(0, 300) } : {}) } as never)
}

/** gmail_send: queue the message and show a card; the interval sends it when the hold ends. */
export function holdSend(c: Pick<ToolCtx, 'ctx' | 't'>, m: { to: string[]; subject: string; body: string; threadId?: string }): string {
  const id = uid()
  const dueAt = Date.now() + HOLD_MS
  const entry = c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'outbox', id, pluginId: 'google', summary: `Email to ${m.to.join(', ')}: ${m.subject}`.slice(0, 200), dueAt, status: 'held' }, c.t.author)
  outbox(c.ctx).put({ id, agentId: c.t.agent.id, tAgentId: c.t.tAgentId, entryId: entry.entryId, ...m, dueAt, status: 'held' })
  c.ctx.inbox.publish(heldItem(outbox(c.ctx).get(id)!))
  c.ctx.audit.log('google_send_queued', c.t.agent.id, { id, to: m.to, subject: m.subject })
  return 'Queued; sends in 90 s unless cancelled'
}

let sweeping = false
/** Send what is due. Never retries: a failure shows on the card. Older than 10 minutes past due (server was down): not sent. */
export async function sweep(ctx: Ctx, now = Date.now()): Promise<void> {
  if (sweeping) return
  sweeping = true
  try {
    for (const snapshot of outbox(ctx).list()) {
      const h = outbox(ctx).get(snapshot.id) // re-read: the owner may have cancelled (or disconnected) while an earlier send was in flight
      if (!h) continue
      if (h.status === 'sending') { setStatus(ctx, h, 'failed', 'Interrupted while sending: check Sent mail before resending'); continue } // died mid-send: unknown outcome, never auto-resent
      if (h.status !== 'held') continue
      if (ctx.settings.get().halted) { setStatus(ctx, h, 'cancelled'); ctx.audit.log('google_send_cancelled', h.agentId, { id: h.id, why: 'halted' }); continue }
      if (h.dueAt > now) continue
      if (now - h.dueAt > STALE_MS) { setStatus(ctx, h, 'stale'); continue }
      setStatus(ctx, h, 'sending')
      try {
        await g(ctx, `${GMAIL}/messages/send`, { body: { raw: rfc822(h.to, h.subject, h.body), ...(h.threadId ? { threadId: h.threadId } : {}) } })
        setStatus(ctx, { ...h, status: 'sending' }, 'sent')
        ctx.audit.log('google_sent', h.agentId, { id: h.id, to: h.to, subject: h.subject })
      } catch (e) {
        setStatus(ctx, { ...h, status: 'sending' }, 'failed', errMsg(e))
        ctx.audit.log('google_send_failed', h.agentId, { id: h.id, error: errMsg(e) })
      }
    }
  } finally {
    sweeping = false
  }
}

export function startOutbox(ctx: Ctx): () => void {
  const t = setInterval(() => void sweep(ctx).catch((e) => console.error('[google] outbox sweep failed:', errMsg(e))), TICK_MS)
  t.unref()
  void sweep(ctx).catch(() => {}) // boot: anything long overdue becomes "Not sent"
  return () => clearInterval(t)
}

const heldItem = (h: Held): InboxPublish => ({
  id: `held:${h.id}`, pluginId: 'google', agentId: h.agentId, kind: 'held', title: 'Email about to send', summary: `Email to ${h.to.join(', ')}: ${h.subject}`.slice(0, 200),
  actionable: true, href: `chat/${h.tAgentId}?entry=${h.entryId}`, actions: [{ id: 'cancel', label: 'Cancel send', style: 'danger' }], createdAt: h.dueAt - HOLD_MS,
})

/** Boot reconcile: sends still inside their hold window. */
export const heldInbox = (ctx: Ctx): InboxPublish[] => outbox(ctx).list().filter((h) => h.status === 'held').map(heldItem)

/** Owner cancels a held send (the cancel route and the inbox button). */
export function cancelHeld(ctx: Ctx, id: string): void {
  const h = outbox(ctx).get(id)
  if (!h) throw new HttpError(404, 'No such outgoing message')
  if (h.status !== 'held') throw new HttpError(409, h.status === 'sent' || h.status === 'sending' ? 'Too late: it was already sent' : `Already ${h.status}`)
  setStatus(ctx, h, 'cancelled')
  ctx.audit.log('google_send_cancelled', h.agentId, { id: h.id, why: 'owner' })
}

export function outboxRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/apps/google/outbox/:id/cancel', (c) => (cancelHeld(ctx, c.req.param('id')), c.json({ ok: true })))
}

/** Disconnect: held sends are cancelled and the queue is emptied. */
export function clearOutbox(ctx: Ctx): void {
  for (const h of outbox(ctx).list()) {
    if (h.status === 'held') setStatus(ctx, h, 'cancelled')
    outbox(ctx).del(h.id)
  }
}
