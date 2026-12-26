import crypto from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import { open, seal } from '../../secrets.js'
import { HttpError } from '../../util.js'
import { recordError } from '../../errors.js'
import { redact } from '../../redact.js'
import { stripNoReply } from '@boathouse/protocol'
import { due, heldPushes, hold, isQuiet } from './quiet.js'
import { CtxWeakMap, CtxWeakSet } from '../../rawctx.js'

export type PushResult = 'sent' | 'failed' | 'limited' | 'unconfigured' | 'off' | 'held'
export const DEFAULT_SERVER = 'https://ntfy.sh'
export const PUSH_TIMEOUT_MS = 5000
export const PUSHES_PER_HOUR = 20
/** A failed push is tried once more after this long (a Mac that just woke has no network yet). Tests shorten it. */
export const retry = { ms: 15_000 }
const TOPIC = /^[A-Za-z0-9_-]{8,64}$/
const B32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** Injectable for tests. */
export const net = { fetch: (input: string | URL, init?: RequestInit): Promise<Response> => globalThis.fetch(input, init) }
export const clock = { now: () => Date.now() }

export interface NotifyConfig { id: 'main'; provider: 'ntfy'; topicSealed: string; server: string }
export const configs = (ctx: Ctx) => ctx.store<NotifyConfig>('notify_config')
export const config = (ctx: Ctx): NotifyConfig | undefined => configs(ctx).get('main')

export const newTopic = (): string => `boathouse-${Array.from(crypto.randomBytes(20), (b) => B32[b % 32]).join('')}`
export const mask = (t: string): string => (t.length <= 4 ? '…' : `${t.slice(0, 2)}…${t.slice(-2)}`)

/** https only, except localhost; no credentials, path or query. */
export function checkServer(v: unknown): string {
  let u: URL
  try { u = new URL(String(v)) } catch { throw new HttpError(400, 'The server must be a URL such as https://ntfy.sh') }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new HttpError(400, 'The server must use https')
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) throw new HttpError(400, 'Give just the server address, without a path or login')
  return u.origin
}
export function checkTopic(v: unknown): string {
  if (typeof v !== 'string' || !TOPIC.test(v)) throw new HttpError(400, 'The topic must be 8-64 letters, digits, - or _')
  return v
}

/** Save the config; returns the plain topic once so the owner can type it into the phone app. */
export function saveConfig(ctx: Ctx, i: { topic?: unknown; server?: unknown }): { topic: string; server: string } {
  const cur = config(ctx)
  const topic = i.topic !== undefined ? checkTopic(i.topic) : cur ? open(ctx.cfg.dataRoot, cur.topicSealed) : newTopic()
  const server = i.server !== undefined ? checkServer(i.server) : cur?.server ?? DEFAULT_SERVER
  configs(ctx).put({ id: 'main', provider: 'ntfy', topicSealed: seal(ctx.cfg.dataRoot, topic), server })
  ctx.audit.log('notify_configured', undefined, { server }) // never the topic
  return { topic, server }
}

// ponytail: in memory, so a restart forgets which pushes to clear; persist via a store if that matters.
const pushed = new Set<string>()
const sent = new Map<string, number[]>()
const header = (s: string): string => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`)

/** ntfy sequence ids ride in a URL path: keep them to a safe charset (inbox ids carry a colon). */
export const seqId = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64)

/** App scheme, or the https /open page. Anything else (a bare https host, another path) is dropped. */
const CLICK = /^(?:(?:boathouse|grokbot-clone):\/\/|https:\/\/[^\s/]+\/open\?)/
/** One POST to <server>/<topic>; throws on a network error or a non-2xx. Shared with the devices plugin's phone ping. */
export async function post(server: string, topic: string, m0: { title?: string; message: string; urgent?: boolean; click?: string; image?: Buffer; id?: string }): Promise<void> {
  const m = { ...m0, message: redact(m0.message), ...(m0.title ? { title: redact(m0.title) } : {}) } // ntfy topics are public
  const res = await net.fetch(`${server}/${topic}`, {
    method: m.image ? 'PUT' : 'POST',
    headers: { ...(m.image ? { Filename: 'screen.jpg', Message: header(m.message.replace(/[\r\n]+/g, ' ').slice(0, 500)) } : {}), ...(m.title ? { Title: header(m.title.replace(/[\r\n]+/g, ' ').slice(0, 80)) } : {}), ...(m.urgent ? { Priority: '4' } : {}), ...(m.click && CLICK.test(m.click) ? { Click: m.click } : {}), ...(m.id ? { 'X-Sequence-ID': seqId(m.id) } : {}) },
    body: m.image ? new Uint8Array(m.image) : m.message.slice(0, 500),
    signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

/** POST to <server>/<topic>. 5 s timeout, one retry in the background after 15 s, 20 successful pushes per hour per Bot. */
export async function push(ctx: Ctx, agentId: string, m: { title?: string; message: string; urgent?: boolean; click?: string; image?: Buffer; id?: string; /** Sent in quiet hours too: a reminder the owner timed, or a card that blocks work. */ evenQuiet?: boolean; /** The caller sends it again itself, so no background retry. */ once?: boolean }): Promise<PushResult> {
  m = { ...m, message: stripNoReply(m.message) }
  if (!m.message) return 'sent' // nothing to say: NO_REPLY is never pushed
  if (!ctx.settings.get().budget.ntfy) return 'off' // the Notifications switch (budget.ntfy): off means no phone push of any kind
  const c = config(ctx)
  if (!c) return 'unconfigured'
  if (!m.evenQuiet && isQuiet(ctx, agentId)) {
    hold(ctx, agentId, m, m.id ? seqId(m.id) : undefined)
    return 'held'
  }
  const now = clock.now()
  const recent = (sent.get(agentId) ?? []).filter((t) => now - t < 3_600_000)
  if (recent.length >= PUSHES_PER_HOUR) {
    sent.set(agentId, recent)
    return 'limited'
  }
  sent.set(agentId, recent)
  const topic = open(ctx.cfg.dataRoot, c.topicSealed)
  const deliver = async (): Promise<void> => {
    await post(c.server, topic, m)
    sent.set(agentId, [...(sent.get(agentId) ?? []), clock.now()]) // only a delivered push uses the allowance
    if (m.id) {
      const k = seqId(m.id)
      pushed.delete(k)
      pushed.add(k)
      if (pushed.size > 500) pushed.delete(pushed.values().next().value as string)
    }
    ctx.audit.log('notify_sent', agentId, { urgent: !!m.urgent, chars: m.message.length }) // never the topic or the text
  }
  try {
    await deliver()
    return 'sent'
  } catch (e) {
    recordError(e, { source: 'notify', scope: 'push', botId: agentId })
    ctx.audit.log('notify_failed', agentId, { error: e instanceof Error ? e.name : 'error' })
    if (m.once) return 'failed'
    const t = setTimeout(() => void deliver().catch(() => {}), retry.ms) // ponytail: one background retry, the caller already has 'failed'
    t.unref()
    return 'failed'
  }
}

/**
 * The owner dealt with the item on another surface: mark its phone notification read and dismiss it (ntfy `PUT <topic>/<seq>/clear`).
 * Best effort: a missing config, a timeout or a non-2xx is swallowed. `id` is the same one passed to `push`.
 */
export async function clear(ctx: Ctx, id: string): Promise<void> {
  const c = config(ctx)
  const k = seqId(id)
  heldPushes(ctx).del(k) // dealt with during quiet hours: leave it out of the summary
  if (!c || !pushed.delete(k)) return // never pushed (or already cleared): no traffic
  try {
    const res = await net.fetch(`${c.server}/${open(ctx.cfg.dataRoot, c.topicSealed)}/${k}/clear`, { method: 'PUT', signal: AbortSignal.timeout(PUSH_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    ctx.audit.log('notify_cleared', undefined, {}) // never the topic
  } catch (e) {
    ctx.audit.log('notify_clear_failed', undefined, { error: e instanceof Error ? e.name : 'error' })
  }
}

/** Quiet hours ended: one short summary. The rows go only once it is on its way, so a full hour limit or no network keeps them for later. */
export async function flushHeld(ctx: Ctx): Promise<void> {
  const d = due(ctx)
  if (!d || flushing.has(ctx) || clock.now() < (flushAfter.get(ctx) ?? 0)) return
  flushing.add(ctx)
  try {
    const res = await push(ctx, 'owner', { title: 'Tabs', message: d.message, evenQuiet: true, once: true })
    if (res === 'failed') flushAfter.set(ctx, clock.now() + FLUSH_AGAIN_MS)
    else if (res !== 'limited') for (const id of d.ids) heldPushes(ctx).del(id) // 'off' and 'unconfigured': the owner no longer wants a push
  } finally { flushing.delete(ctx) }
}
const flushing = new CtxWeakSet()
/** After a failed summary (a computer that just woke has no network yet), the next try. */
const FLUSH_AGAIN_MS = 2 * 60_000
const flushAfter = new CtxWeakMap<number>()

export const ntfyNotifier = { push }
/** Test hook: forget the per-Bot counters. */
export const resetPushLimits = (): void => (sent.clear(), pushed.clear())
