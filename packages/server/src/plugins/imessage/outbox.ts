import { notifyFailure, recordError } from '../../errors.js'
import { log } from '../../log.js';
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import type { ToolCtx } from '../../tools/types.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { getHost } from './host.js'
import { CtxWeakSet } from '../../rawctx.js'

export const HOLD_MS = 90_000
export const STALE_MS = 600_000
const TICK_MS = 5_000
const KEEP_MS = 24 * 3600_000
export const LIMIT_PER_MIN = 3
export const LIMIT_PER_HOUR = 10

export interface Held {
  id: string
  /** Coll agent_id column: the Bot that queued it. */
  agentId: string
  tAgentId: string
  entryId: string
  /** Normalised handle. */
  to: string
  /** Erased the moment the entry leaves `held`. */
  text: string
  createdAt: number
  dueAt: number
  status: 'held' | 'sending' | 'sent' | 'cancelled' | 'failed' | 'stale'
  error?: string
}
export const outbox = (ctx: Ctx) => ctx.store<Held>('imessage_outbox')

const setStatus = (ctx: Ctx, h: Held, status: Held['status'], error?: string): void => {
  if (status === 'failed' || status === 'stale') recordError(new Error(error ?? (status === 'stale' ? 'Not sent: it was overdue when the app came back' : 'send failed')), { source: 'imessage', scope: 'send', botId: h.agentId }) // every path that marks a send failed shows up in Health
  outbox(ctx).put({ ...h, status, ...(status === 'held' ? {} : { text: '' }), ...(error ? { error: error.slice(0, 300) } : {}) })
  ctx.tx.update(h.entryId, { status: status === 'sending' ? 'held' : status, ...(error ? { error: error.slice(0, 300) } : {}) } as never)
}

/** Rate limit over every Bot's sends (cancelled ones did not go out). Throws the tool error. */
export function checkRate(ctx: Ctx, now = Date.now()): void {
  const sent = outbox(ctx).list().filter((h) => h.status !== 'cancelled')
  if (sent.filter((h) => now - h.createdAt < 60_000).length >= LIMIT_PER_MIN || sent.filter((h) => now - h.createdAt < 3600_000).length >= LIMIT_PER_HOUR)
    throw new Error('send limit reached; ask the owner')
}

/** messages_send: record the hold and a card; the interval sends it when the hold ends. */
export function holdText(c: Pick<ToolCtx, 'ctx' | 't'>, m: { to: string; name: string; text: string }): string {
  checkRate(c.ctx)
  const id = uid()
  const now = Date.now()
  const dueAt = now + HOLD_MS
  const snippet = m.text.length > 40 ? `${m.text.slice(0, 40)}…` : m.text
  const entry = c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'outbox', id, pluginId: 'imessage', summary: `Text to ${m.name}: ${snippet}`.slice(0, 200), dueAt, status: 'held' }, c.t.author)
  outbox(c.ctx).put({ id, agentId: c.t.agent.id, tAgentId: c.t.tAgentId, entryId: entry.entryId, to: m.to, text: m.text, createdAt: now, dueAt, status: 'held' })
  c.ctx.audit.log('imessage_send_queued', c.t.agent.id, { id, handle: m.to, chars: m.text.length })
  return id
}

const sweeping = new CtxWeakSet()
/** Send what is due. Never retries. `sending` found here died mid-send: unknown outcome, never auto-resent. */
export async function sweep(ctx: Ctx, now = Date.now()): Promise<void> {
  if (sweeping.has(ctx)) return
  sweeping.add(ctx)
  try {
    for (const snapshot of outbox(ctx).list()) {
      const h = outbox(ctx).get(snapshot.id) // re-read: the owner may have cancelled (or disconnected) while an earlier send was in flight
      if (!h) continue
      if (h.status === 'sending') { setStatus(ctx, h, 'failed', 'Interrupted while sending: check Messages before resending'); continue }
      if (h.status !== 'held') { if (now - h.createdAt > KEEP_MS) outbox(ctx).del(h.id); continue }
      if (ctx.settings.get().halted) { setStatus(ctx, h, 'cancelled'); ctx.audit.log('imessage_send_cancelled', h.agentId, { id: h.id, why: 'halted' }); continue }
      if (h.dueAt > now) continue
      if (now - h.dueAt > STALE_MS) { setStatus(ctx, h, 'stale'); continue }
      setStatus(ctx, h, 'sending')
      try {
        await getHost().imsg(ctx, 'send', { to: h.to, text: h.text, ref: h.id })
        setStatus(ctx, { ...h, status: 'sending' }, 'sent')
        ctx.audit.log('imessage_send', h.agentId, { id: h.id, handle: h.to, chars: h.text.length })
      } catch (e) {
        setStatus(ctx, { ...h, status: 'sending' }, 'failed', errMsg(e))
        ctx.audit.log('imessage_send_failed', h.agentId, { id: h.id, handle: h.to, chars: h.text.length, error: errMsg(e) })
      }
    }
  } finally {
    sweeping.delete(ctx)
  }
}

export function startOutbox(ctx: Ctx): () => void {
  const t = setInterval(() => void sweep(ctx).catch((e) => log.error('imessage', '[imessage] outbox sweep failed:', { extra: errMsg(e) })), TICK_MS)
  t.unref()
  void sweep(ctx).catch((e) => notifyFailure(ctx, { id: `imessage:boot-sweep`, title: "Couldn't check unsent messages", summary: 'Scheduled sends may be stuck. Open Outbox and retry.', source: 'imessage', scope: 'outbox', err: e })) // boot: anything long overdue becomes "Not sent"
  return () => clearInterval(t)
}

export function outboxRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/apps/imessage/outbox/:id/cancel', (c) => {
    const h = outbox(ctx).get(c.req.param('id'))
    if (!h) throw new HttpError(404, 'No such outgoing text')
    if (h.status !== 'held') throw new HttpError(409, h.status === 'sent' || h.status === 'sending' ? 'Too late: it was already sent' : `Already ${h.status}`)
    setStatus(ctx, h, 'cancelled')
    ctx.audit.log('imessage_send_cancelled', h.agentId, { id: h.id, why: 'owner' })
    return c.json({ ok: true })
  })
}

/** Disconnect: held texts are cancelled and the queue is emptied. */
export function clearOutbox(ctx: Ctx): void {
  for (const h of outbox(ctx).list()) {
    if (h.status === 'held') setStatus(ctx, h, 'cancelled')
    outbox(ctx).del(h.id)
  }
}

/** Stop all: cancel every held text now, the same way sweep does when halted. Returns how many. */
export function haltOutbox(ctx: Ctx): number {
  let n = 0
  for (const h of outbox(ctx).list()) {
    if (h.status !== 'held') continue
    setStatus(ctx, h, 'cancelled'); ctx.audit.log('imessage_send_cancelled', h.agentId, { id: h.id, why: 'halted' }); n++
  }
  return n
}
