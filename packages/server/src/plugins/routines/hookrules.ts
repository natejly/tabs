import crypto from 'node:crypto'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { parseSecretRef } from '@boathouse/protocol'
import { derefSecret } from '../secrets/providers.js'
import { cleanPayload, PAYLOAD_MAX } from './triggers.js'

/** P76: what an owner can set on a webhook routine beyond its secret URL. All optional; a routine with no config behaves as before. */
export type HookOp = 'eq' | 'ne' | 'contains' | 'startsWith' | 'in' | 'exists'
export interface HookFilter { path: string; op: HookOp; value?: string }
export interface HookConfig {
  /** Event text for the run, with {{body.a.b}} / {{headers.x}} / {{query.x}} / {{body}} / {{request}} slots. Empty = the cleaned body. Rendered values are tagged data, never prompt. */
  template?: string
  /** Header carrying the HMAC-SHA256 of the raw body. Checked only when a secret is set. */
  hmacHeader?: string
  hmacEncoding?: 'hex' | 'base64'
  /** Text before the digest in the header (GitHub: "sha256="). Unset = an optional "sha256=" is accepted. */
  hmacPrefix?: string
  /** Every filter must match. Paths start with body., headers. or query.; `[]` in a path means "any element". */
  filters?: HookFilter[]
  /** Path whose value identifies a delivery; a repeat within DEDUPE_MS is dropped. */
  dedupePath?: string
  /** Deliveries with the same value at coalescePath (empty = all) arriving within this many seconds run once, with the latest. 0 = off, else 10-3600. */
  coalesceSec?: number
  coalescePath?: string
  /** A held delivery (replayed by a relay) older than this many seconds is skipped. 0 = never. */
  skipOlderSec?: number
}
export const hookConfigSchema = z.object({
  template: z.string().max(4000).optional(),
  hmacHeader: z.string().regex(/^[A-Za-z0-9-]{1,100}$/).optional(),
  hmacEncoding: z.enum(['hex', 'base64']).optional(),
  hmacPrefix: z.string().max(30).optional(),
  hmacSecret: z.string().max(500).optional(),
  filters: z.array(z.object({ path: z.string().min(1).max(200), op: z.enum(['eq', 'ne', 'contains', 'startsWith', 'in', 'exists']), value: z.string().max(500).optional() })).max(16).optional(),
  dedupePath: z.string().max(200).optional(),
  coalesceSec: z.number().int().min(0).max(3600).refine((n) => n === 0 || n >= 10, 'Use 0 or at least 10 seconds').optional(),
  coalescePath: z.string().max(200).optional(),
  skipOlderSec: z.number().int().min(0).max(86_400).optional(),
})
export type Outcome = 'accepted' | 'duplicate' | 'coalesced' | 'rejected_signature' | 'filtered' | 'rate_limited' | 'expired' | 'disabled' | 'dispatch_failed'
export interface Delivery {
  at: number; outcome: Outcome
  /** 'none' when no secret is set. */
  signature: 'none' | 'ok' | 'bad'
  query: Record<string, string>; headers: Record<string, string>; body: string
  /** The event text the run got (accepted only). */
  prompt?: string
}
interface Doc extends HookConfig { id: string; agentId: string; hmacSealed?: string; seen?: Record<string, number>; log?: Delivery[] }

export const DEDUPE_MS = 7 * 86_400_000
export const LOG_KEEP = 50
/** Repeats and filtered requests are noise: keep fewer of them so they cannot push real deliveries out. */
export const LOG_KEEP_NOISE = 20
const SEEN_MAX = 1000
const BODY_LOG_MAX = 64 * 1024
const VALUE_MAX = 2000
const coll = (ctx: Ctx) => ctx.store<Doc>('routinehooks')

const SECRET_HEADERS = /^(authorization|cookie|x-api-key|x-hub-signature.*|x-signature.*|.*token.*)$/i
const safeHeaders = (h: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(h).filter(([k]) => !SECRET_HEADERS.test(k)).map(([k, v]) => [k, v.slice(0, 200)]))

/** The webhook's shared secret at the moment a delivery is checked: a pasted value, or a secret-provider reference read now (never stored). Undefined when none is set; a reference that cannot be read throws. */
export async function hookSecret(ctx: Ctx, id: string): Promise<string | undefined> {
  const sealed = coll(ctx).get(id)?.hmacSealed
  return sealed ? derefSecret(ctx, open(ctx.cfg.dataRoot, sealed)) : undefined
}
export const getHookDoc = (ctx: Ctx, id: string): Doc | undefined => coll(ctx).get(id)
/** The owner's view: no sealed secret, only whether one is set. */
export function hookView(ctx: Ctx, id: string): HookConfig & { hmac: boolean } {
  const { id: _i, agentId: _a, hmacSealed, seen: _s, log: _l, ...cfg } = coll(ctx).get(id) ?? { id, agentId: '' }
  return { ...cfg, hmac: !!hmacSealed }
}
/** `hmacSecret`: a string sets it, '' clears it, undefined keeps it. */
export function putHookConfig(ctx: Ctx, id: string, agentId: string, cfg: HookConfig, hmacSecret?: string): void {
  const old = coll(ctx).get(id)
  const hmacSealed = hmacSecret === undefined ? old?.hmacSealed : hmacSecret ? seal(ctx.cfg.dataRoot, hmacSecret) : undefined
  coll(ctx).put({ ...cfg, id, agentId, ...(hmacSealed ? { hmacSealed } : {}), ...(old?.seen ? { seen: old.seen } : {}), ...(old?.log ? { log: old.log } : {}) })
}
export const listDeliveries = (ctx: Ctx, id: string): Delivery[] => [...(coll(ctx).get(id)?.log ?? [])].reverse()

/** Values at a dotted path, arrays by index or `[]` for every element. Empty when missing. */
export function getPaths(root: unknown, path: string): unknown[] {
  let cur: unknown[] = [root]
  for (const k of path.split('.')) {
    const wild = k.endsWith('[]')
    const key = wild ? k.slice(0, -2) : k
    const next: unknown[] = []
    for (const v of cur) {
      if (v === null || typeof v !== 'object') continue
      const got = key === '' ? v : Object.prototype.hasOwnProperty.call(v, key) ? (v as Record<string, unknown>)[key] : undefined
      if (got === undefined) continue
      if (wild) { if (Array.isArray(got)) next.push(...got) } else next.push(got)
    }
    cur = next
  }
  return cur
}
export const getPath = (root: unknown, path: string): unknown => getPaths(root, path)[0]
const str = (v: unknown): string => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v))

/** A request value must not be able to invoke a skill, mention a person or open a command: break `$x`, `@x` and a line-leading `/x` with a zero-width space. */
export function neutralize(s: string): string {
  return s.replace(/[$@]/g, (c) => `${c}​`).replace(/^\//gm, '/​')
}
/** `{{body.a.b}}`, `{{headers.x}}`, `{{query.x}}`, `{{body}}`, `{{request}}`. Each value is neutralized, cut, and wrapped in a nonce tag so the model can tell data from the owner's text. */
export function render(template: string, root: { body?: unknown; headers?: unknown; query?: unknown }, nonce = crypto.randomBytes(6).toString('hex')): string {
  const tag = `webhook-data-${nonce}`
  return template.replace(/\{\{\s*([\w.\[\]-]+)\s*\}\}/g, (_m, p: string) => {
    const v = p === 'request' ? root : getPath(root, p)
    const s = neutralize(str(v)).replaceAll('<webhook-data', '<​webhook-data').slice(0, VALUE_MAX)
    return s ? `<${tag}>${s}</${tag}>` : ''
  }).slice(0, PAYLOAD_MAX)
}
export function passes(filters: HookFilter[] | undefined, root: unknown): boolean {
  return (filters ?? []).every((f) => {
    const vals = getPaths(root, f.path)
    if (f.op === 'exists') return vals.length > 0
    const want = f.value ?? ''
    const list = f.op === 'in' ? want.split(',').map((x) => x.trim()) : []
    const one = (v: unknown): boolean => {
      const s = str(v)
      return f.op === 'eq' ? s === want : f.op === 'startsWith' ? s.startsWith(want) : f.op === 'in' ? list.includes(s) : s.includes(want)
    }
    return f.op === 'ne' ? vals.every((v) => str(v) !== want) : vals.some(one)
  })
}
export function signatureOk(secret: string, raw: string, got: string | undefined, enc: 'hex' | 'base64' = 'hex', prefix?: string): boolean {
  if (!got) return false
  const want = crypto.createHmac('sha256', secret).update(raw).digest()
  let g = got.trim()
  if (prefix) { if (!g.startsWith(prefix)) return false; g = g.slice(prefix.length) } else g = g.replace(/^sha256=/i, '')
  const have = Buffer.from(g, enc)
  return have.length === want.length && crypto.timingSafeEqual(have, want)
}

/** Coalescing buffers, per routine and key. In memory: a restart drops a pending batch (the window is at most an hour). */
const batches = new Map<string, { text: string; timer: NodeJS.Timeout }>()

export interface Verdict { outcome: Outcome; /** Text for the run; absent unless outcome is accepted. */ text?: string }
export interface Request { headers: Record<string, string>; query: Record<string, string>; raw: string }

/** Append one entry; repeats and filtered requests are capped lower than the rest. */
export function logDelivery(ctx: Ctx, r: { id: string; agentId: string }, req: Request, outcome: Outcome, now: number, o: { signature?: Delivery['signature']; prompt?: string; seen?: Record<string, number> } = {}): void {
  const doc = coll(ctx).get(r.id)
  const entry: Delivery = { at: now, outcome, signature: o.signature ?? 'none', query: req.query, headers: safeHeaders(req.headers), body: redactSecrets(req.raw).slice(0, BODY_LOG_MAX), ...(o.prompt ? { prompt: redactSecrets(o.prompt) } : {}) }
  const noisy = (d: Delivery) => d.outcome === 'duplicate' || d.outcome === 'filtered'
  let log = [...(doc?.log ?? []), entry]
  if (log.filter(noisy).length > LOG_KEEP_NOISE) { const drop = log.findIndex(noisy); log = log.filter((_, i) => i !== drop) }
  try { coll(ctx).put({ ...(doc ?? { id: r.id, agentId: r.agentId }), ...(o.seen ? { seen: o.seen } : {}), log: log.slice(-LOG_KEEP) }) } catch { /* bookkeeping only */ }
}

/** Decide what one delivery does and log it. `fire` receives the event text (now, or when a coalescing window closes). */
export function handleDelivery(ctx: Ctx, r: { id: string; agentId: string }, req: Request, fire: (text: string) => boolean, now: number, secret?: string): Verdict {
  const doc = coll(ctx).get(r.id)
  const { raw } = req
  let signature: Delivery['signature'] = 'none'
  const done = (outcome: Outcome, o: { prompt?: string; seen?: Record<string, number> } = {}): Verdict => { logDelivery(ctx, r, req, outcome, now, { signature, ...o }); return { outcome } }
  if (doc?.hmacSealed) {
    // `secret` is read by the caller just before (hookSecret); a stored reference that was not resolved fails closed
    const want = secret ?? open(ctx.cfg.dataRoot, doc.hmacSealed)
    const ok = !!want && !parseSecretRef(want) && signatureOk(want, raw, req.headers[(doc.hmacHeader || 'x-hub-signature-256').toLowerCase()], doc.hmacEncoding, doc.hmacPrefix)
    signature = ok ? 'ok' : 'bad'
    if (!ok) return done('rejected_signature')
  }
  let body: unknown = raw
  try { body = JSON.parse(raw) } catch { /* plain text */ }
  const root = { body, headers: safeHeaders(req.headers), query: req.query } // no auth headers in anything a run or a filter can read
  if (!passes(doc?.filters, root)) return done('filtered')
  let seen = doc?.seen
  if (doc?.dedupePath) {
    const key = str(getPath(root, doc.dedupePath))
    if (key) {
      const live = Object.fromEntries(Object.entries(seen ?? {}).filter(([, t]) => now - t < DEDUPE_MS))
      if (key in live) return done('duplicate')
      seen = Object.fromEntries(Object.entries({ ...live, [key]: now }).slice(-SEEN_MAX))
    }
  }
  const text = doc?.template ? render(doc.template, { ...root }) : cleanPayload(raw)
  if (doc?.coalesceSec) {
    const bk = `${r.id}|${doc.coalescePath ? str(getPath(root, doc.coalescePath)) : ''}`
    const b = batches.get(bk)
    if (b) { b.text = text; return done('coalesced', { seen, prompt: text }) } // the run gets the latest
    const timer = setTimeout(() => { const t = batches.get(bk); batches.delete(bk); if (t) fire(t.text) }, doc.coalesceSec * 1000)
    timer.unref?.()
    batches.set(bk, { text, timer })
    return done('accepted', { seen, prompt: text })
  }
  if (!fire(text)) return done('dispatch_failed')
  logDelivery(ctx, r, req, 'accepted', now, { signature, prompt: text, seen })
  return { outcome: 'accepted', text }
}

/** A delivery a relay held while this computer was off. Skipped if the routine says it is too old. */
export interface Held { routineId: string; receivedAt: number; headers: Record<string, string>; query?: Record<string, string>; body: string }
export async function replayHeld(ctx: Ctx, items: Held[], admit: (routineId: string, text: string) => boolean, now: number): Promise<Array<{ routineId: string; outcome: Outcome | 'unknown' }>> {
  const out: Array<{ routineId: string; outcome: Outcome | 'unknown' }> = []
  for (const h of items) out.push(await (async () => {
    const r = ctx.scheduler.get(h.routineId)
    if (!r || r.trigger.kind !== 'webhook' || r.state !== 'active') return { routineId: h.routineId, outcome: 'unknown' as const }
    const req: Request = { headers: Object.fromEntries(Object.entries(h.headers).map(([k, v]) => [k.toLowerCase(), v])), query: h.query ?? {}, raw: h.body }
    const skip = coll(ctx).get(r.id)?.skipOlderSec
    if (skip && now - h.receivedAt > skip * 1000) { logDelivery(ctx, r, req, 'expired', now); return { routineId: r.id, outcome: 'expired' as const } }
    let secret: string | undefined
    try { secret = await hookSecret(ctx, r.id) } catch { secret = '' } // an unreadable reference rejects the delivery (an empty secret never matches)
    return { routineId: r.id, outcome: handleDelivery(ctx, r, req, (t) => admit(r.id, t), now, secret).outcome }
  })())
  return out
}
