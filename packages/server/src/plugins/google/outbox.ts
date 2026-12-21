import { redact } from '../../redact.js'
import { denyNonOwner } from '../../auth.js'
import { notifyFailure, recordError } from '../../errors.js'
import { log } from '../../log.js';
import type { InboxPublish } from '@boathouse/protocol'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import type { ToolCtx } from '../../tools/types.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { type Account, accounts, g, refOf } from './client.js'
import { mdToText, rfc822 } from './mail.js'
import { threadContext } from './tools.js'
import { type Verify, verifySent } from './verify.js'
import { drafts, draftCard, googleWidgets } from './widgets.js'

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
  /** The account it sends from (rows queued before multiple accounts have none: 'main'). */
  accountId?: string
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  /** Markdown-light source (see mail.ts). */
  body: string
  threadId?: string
  dueAt: number
  /** The hold this message got (the From account's setting when it was queued; rows from before have none: 90 s). */
  holdMs?: number
  status: 'held' | 'sending' | 'sent' | 'cancelled' | 'failed' | 'stale'
  /** Read-back of the sent message from that account's Sent mail (set after sending). */
  verify?: Verify
}
export const outbox = (ctx: Ctx) => ctx.store<Held>('google_outbox')

const setStatus = (ctx: Ctx, h: Held, status: Held['status'], error?: string, url?: string): void => {
  const cur = outbox(ctx).get(h.id)
  if (status !== 'held') ctx.inbox.retract(`held:${h.id}`)
  if (status === 'failed' || status === 'stale') recordError(new Error(error ?? (status === 'stale' ? 'Not sent: it was overdue when the app came back' : 'send failed')), { source: 'google', scope: 'send', botId: h.agentId }) // every path that marks a send failed shows up in Health
  if (cur) outbox(ctx).put({ ...cur, status }) // never re-create a row that was removed meanwhile (account removed during a send)
  ctx.tx.update(h.entryId, { status: status === 'sending' ? 'held' : status, ...(error ? { error: error.slice(0, 300) } : {}), ...(url ? { url } : {}) } as never)
}
/** Record and audit the read-back; the mail is sent whatever it says. */
function setVerify(ctx: Ctx, h: Held, v: Verify): void {
  const cur = outbox(ctx).get(h.id)
  if (cur) outbox(ctx).put({ ...cur, verify: v })
  ctx.tx.update(h.entryId, { verify: v } as never)
  logVerify(ctx, h, v)
}
const logVerify = (ctx: Ctx, h: Held, v: Verify): void =>
  void (v.state === 'ok' ? ctx.audit.log('google_send_verified', h.agentId, { id: h.id }) : ctx.audit.log(v.state === 'differs' ? 'google_send_verify_diff' : 'google_send_verify_unread', h.agentId, { id: h.id, diffs: v.diffs }))

/** Ids being sent right now. A message goes out only after `claim` succeeded for it: sweep, "send now" and a double click cannot overlap. */
const inflight = new Set<string>()
/** Atomically (no await in between) move a held message to 'sending'; undefined when it is not held or someone else has it. */
function claim(ctx: Ctx, id: string): Held | undefined {
  if (inflight.has(id)) return undefined
  const h = outbox(ctx).get(id)
  if (!h || h.status !== 'held') return undefined
  inflight.add(id)
  setStatus(ctx, h, 'sending')
  return h
}

/** Send through Gmail; returns a permalink and the sent message's id. Throws on failure. */
async function transmit(ctx: Ctx, h: Held): Promise<{ url?: string; id?: string }> {
  const r = (await g(ctx, `${GMAIL}/messages/send`, { body: { raw: rfc822(h.to, h.subject, h.body, { cc: h.cc, bcc: h.bcc }), ...(h.threadId ? { threadId: h.threadId } : {}) } }, h.accountId ?? 'main')) as { id?: string; threadId?: string } | undefined
  const email = accounts(ctx).get(h.accountId ?? 'main')?.email
  const ref = r?.id ?? r?.threadId
  return { id: r?.id, ...(email && ref ? { url: `https://mail.google.com/mail/u/${email}/#sent/${encodeURIComponent(ref)}` } : {}) }
}
const verifyOf = (ctx: Ctx, h: Held, id?: string): Promise<Verify> => verifySent(ctx, h.accountId ?? 'main', id, h)
/** A claimed message goes out; the card and audit show the result. */
async function deliver(ctx: Ctx, h: Held): Promise<{ status: 'sent' | 'failed'; url?: string; error?: string }> {
  try {
    const { url, id } = await transmit(ctx, h)
    setStatus(ctx, h, 'sent', undefined, url) // sent is recorded before the read-back: a slow or failing read never makes it look unsent
    ctx.audit.log('google_sent', h.agentId, { id: h.id, to: h.to, subject: h.subject })
    setVerify(ctx, h, await verifyOf(ctx, h, id))
    return { status: 'sent', ...(url ? { url } : {}) }
  } catch (e) {
    setStatus(ctx, h, 'failed', redact(errMsg(e)))
    ctx.audit.log('google_send_failed', h.agentId, { id: h.id, error: redact(errMsg(e)) })
    return { status: 'failed', error: redact(errMsg(e)) }
  } finally {
    inflight.delete(h.id)
  }
}

/**
 * gmail_send: queue the message and show a card; the interval sends it when the hold ends. The hold is the From account's `holdSeconds`;
 * 0 sends at once (after the approval, which is unchanged) and the card is created already 'sent' or 'failed'.
 */
export async function holdSend(c: Pick<ToolCtx, 'ctx' | 't'>, a: Account, m: { to: string[]; cc?: string[]; bcc?: string[]; subject: string; body: string; threadId?: string }): Promise<string> {
  const { ctx } = c
  const id = uid()
  const holdMs = (a.holdSeconds ?? 90) * 1000
  const dueAt = Date.now() + holdMs
  const msg = { ...m, cc: m.cc?.length ? m.cc : undefined, bcc: m.bcc?.length ? m.bcc : undefined }
  const shown = {
    kind: 'outbox' as const, id, pluginId: 'google', summary: `Email to ${m.to.join(', ')}: ${m.subject}`.slice(0, 200), dueAt, holdMs,
    from: { email: a.email, color: a.color, ...(a.label ? { label: a.label } : {}) }, to: m.to, ...(m.cc?.length ? { cc: m.cc } : {}), ...(m.bcc?.length ? { bcc: m.bcc } : {}),
    subject: m.subject.slice(0, 300), preview: mdToText(m.body).slice(0, 200),
  }
  const row: Held = { id, agentId: c.t.agent.id, tAgentId: c.t.tAgentId, entryId: '', accountId: a.id, ...msg, dueAt, holdMs, status: 'held' }
  ctx.audit.log('google_send_queued', c.t.agent.id, { id, from: a.email, to: m.to, cc: m.cc, bcc: m.bcc, subject: m.subject })
  if (holdMs > 0) {
    row.entryId = ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { ...shown, status: 'held' }, c.t.author).entryId
    outbox(ctx).put(row)
    ctx.inbox.publish(heldItem(ctx, row))
    return `Queued; sends in ${holdMs / 1000} s unless cancelled`
  }
  // Persisted as 'sending' before anything leaves: a crash after Gmail accepts leaves a row the sweep reports as "check Sent", never a silent retry.
  row.entryId = ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { ...shown, status: 'held' }, c.t.author).entryId
  outbox(ctx).put({ ...row, status: 'sending' })
  inflight.add(id)
  let result: { status: 'sent' | 'failed'; url?: string; error?: string; verify?: Verify }
  try {
    const { url, id: sentId } = await transmit(ctx, row)
    result = { status: 'sent', url, verify: await verifyOf(ctx, row, sentId) }
  } catch (e) {
    result = { status: 'failed', error: redact(errMsg(e)) }
  } finally {
    inflight.delete(id)
  }
  ctx.tx.update(row.entryId, { status: result.status, ...(result.url ? { url: result.url } : {}), ...(result.verify ? { verify: result.verify } : {}), ...(result.error ? { error: result.error.slice(0, 300) } : {}) } as never)
  if (outbox(ctx).get(id)) outbox(ctx).put({ ...row, status: result.status, ...(result.verify ? { verify: result.verify } : {}) })
  if (result.status === 'failed') {
    recordError(new Error(result.error ?? 'send failed'), { source: 'google', scope: 'send', botId: row.agentId })
    ctx.audit.log('google_send_failed', row.agentId, { id, error: result.error })
    throw new Error(`The email was not sent: ${result.error}`)
  }
  ctx.audit.log('google_sent', row.agentId, { id, to: m.to, subject: m.subject, immediate: true })
  if (result.verify) logVerify(ctx, row, result.verify)
  return 'Sent'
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
      if (h.status === 'sending') { if (!inflight.has(h.id)) setStatus(ctx, h, 'failed', 'Interrupted while sending: check Sent mail before resending'); continue } // died mid-send: unknown outcome, never auto-resent
      if (h.status !== 'held') continue
      if (ctx.settings.get().halted) { setStatus(ctx, h, 'cancelled'); ctx.audit.log('google_send_cancelled', h.agentId, { id: h.id, why: 'halted' }); continue }
      if (ctx.plugins.policy('google', 'gmail_send') === 'block') { setStatus(ctx, h, 'cancelled'); ctx.audit.log('google_send_cancelled', h.agentId, { id: h.id, why: 'blocked' }); continue }
      if (h.dueAt > now) continue
      if (now - h.dueAt > STALE_MS) { setStatus(ctx, h, 'stale'); continue }
      const mine = claim(ctx, h.id)
      if (mine) await deliver(ctx, mine)
    }
  } finally {
    sweeping = false
  }
}

export function startOutbox(ctx: Ctx): () => void {
  const t = setInterval(() => void sweep(ctx).catch((e) => log.error('google', '[google] outbox sweep failed:', { extra: errMsg(e) })), TICK_MS)
  t.unref()
  void sweep(ctx).catch((e) => notifyFailure(ctx, { id: `google:boot-sweep`, title: "Couldn't check unsent messages", summary: 'Scheduled sends may be stuck. Open Outbox and retry.', source: 'google', scope: 'outbox', err: e })) // boot: anything long overdue becomes "Not sent"
  return () => clearInterval(t)
}


const heldItem = (ctx: Ctx, h: Held): InboxPublish => {
  const from = accounts(ctx).get(h.accountId ?? 'main')?.email
  return {
    id: `held:${h.id}`, pluginId: 'google', agentId: h.agentId, kind: 'held', carded: true, title: 'Email about to send',
    summary: `Email to ${h.to.join(', ')}: ${h.subject}${from ? ` (from ${from})` : ''}`.slice(0, 200),
    actionable: true, href: `chat/${h.tAgentId}?entry=${h.entryId}`, actions: [{ id: 'cancel', label: 'Cancel send', style: 'danger' }], createdAt: h.dueAt - (h.holdMs ?? HOLD_MS),
  }
}

/** Boot reconcile: sends still inside their hold window. */
export const heldInbox = (ctx: Ctx): InboxPublish[] => outbox(ctx).list().filter((h) => h.status === 'held').map((h) => heldItem(ctx, h))

const heldOrThrow = (ctx: Ctx, id: string): Held => {
  const h = outbox(ctx).get(id)
  if (!h) throw new HttpError(404, 'No such outgoing message')
  if (h.status !== 'held' || inflight.has(id)) throw new HttpError(409, h.status === 'sent' || h.status === 'sending' || inflight.has(id) ? 'Too late: it was already sent' : `Already ${h.status}`)
  return h
}

/** Owner cancels a held send (the cancel route and the inbox button). */
export function cancelHeld(ctx: Ctx, id: string): void {
  const h = heldOrThrow(ctx, id)
  setStatus(ctx, h, 'cancelled')
  ctx.audit.log('google_send_cancelled', h.agentId, { id: h.id, why: 'owner' })
}

export function outboxRoutes(app: Hono, ctx: Ctx): void {
  const held = (id: string): Held => heldOrThrow(ctx, id)
  app.post('/api/apps/google/outbox/:id/cancel', (c) => (cancelHeld(ctx, c.req.param('id')), c.json({ ok: true })))

  // Skip the rest of the hold. Same send path as the sweep; the claim makes a double click or a sweep tick at the same moment send exactly once.
  app.post('/api/apps/google/outbox/:id/send-now', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    held(c.req.param('id'))
    if (ctx.plugins.policy('google', 'gmail_send') === 'block') throw new HttpError(403, 'Blocked in Apps')
    if (ctx.settings.get().halted) throw new HttpError(403, 'Everything is halted')
    const h = claim(ctx, c.req.param('id'))
    if (!h) throw new HttpError(409, 'Too late: it was already sent')
    ctx.audit.log('google_send_now', h.agentId, { id: h.id })
    return c.json(await deliver(ctx, h))
  })

  // Take it back for editing: cancels the send and returns it as composer data, plus a google.draft card (same as gmail_draft) whose Send queues with a fresh hold.
  app.post('/api/apps/google/outbox/:id/edit', async (c) => {
    const h = held(c.req.param('id'))
    const a = accounts(ctx).get(h.accountId ?? 'main')
    if (!a) throw new HttpError(409, 'That Google account is no longer connected')
    setStatus(ctx, h, 'cancelled')
    ctx.audit.log('google_send_cancelled', h.agentId, { id: h.id, why: 'edit' })
    const data = { to: h.to, cc: h.cc ?? [], bcc: h.bcc ?? [], subject: h.subject, body: h.body, ...(h.threadId ? { threadId: h.threadId } : {}), account: refOf(a) }
    let card: { draftId: string; entryId: string } | undefined
    try {
      const d = (await g(ctx, `${GMAIL}/drafts`, { body: { message: { raw: rfc822(h.to, h.subject, h.body, { cc: h.cc, bcc: h.bcc }), ...(h.threadId ? { threadId: h.threadId } : {}) } } }, a.id)) as { id?: string }
      const row = drafts(ctx).put({ id: String(d.id), agentId: h.agentId, accountId: a.id, to: h.to, ...(h.cc?.length ? { cc: h.cc } : {}), ...(h.bcc?.length ? { bcc: h.bcc } : {}), subject: h.subject, body: h.body, ...(h.threadId ? { threadId: h.threadId } : {}) })
      const ctxInfo = h.threadId ? await threadContext(ctx, a.id, h.threadId) : {}
      const w = draftCard(row)
      const e = ctx.tx.get(h.entryId)
      if (e) {
        const parsed = googleWidgets['google.draft']!.parse({ ...w.data, ...ctxInfo, account: refOf(a) })
        const added = ctx.tx.add(e.agentId, e.sessionId, { kind: 'widget', pluginId: 'google', type: 'google.draft', data: parsed, fallback: w.fallback, state: 'active', toolUseId: uid() }, e.authorAgentId)
        card = { draftId: row.id, entryId: added.entryId }
      }
    } catch (err) {
      log.error('google', `[google] edit: draft card skipped: ${errMsg(err)}`)
    }
    return c.json({ ...data, ...(card ?? {}) })
  })
}

/** Disconnect (or one account removed): its held sends are cancelled and its rows emptied. */
export function clearOutbox(ctx: Ctx, accountId?: string): void {
  for (const h of outbox(ctx).list().filter((x) => !accountId || (x.accountId ?? 'main') === accountId)) {
    if (h.status === 'held') setStatus(ctx, h, 'cancelled')
    outbox(ctx).del(h.id)
  }
}
