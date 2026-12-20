import crypto from 'node:crypto'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { cleanPayload, PAYLOAD_MAX } from './triggers.js'

/** P76: what an owner can set on a webhook routine beyond its secret URL. All optional; a routine with no config behaves as before. */
export interface HookFilter { path: string; op: 'eq' | 'ne' | 'contains' | 'exists'; value?: string }
export interface HookConfig {
  /** Event text for the run, with {{body.a.b}} / {{headers.x}} slots. Empty = the cleaned body. Rendered values are data, never prompt. */
  template?: string
  /** Header carrying the HMAC-SHA256 hex of the raw body ("sha256=" prefix allowed). Checked only when a secret is set. */
  hmacHeader?: string
  filters?: HookFilter[]
  /** Path (body.x or headers.x) whose value identifies a delivery; a repeat within DEDUPE_MS is dropped. */
  dedupePath?: string
  /** Deliveries arriving within this many seconds are merged into one run. 0 = off. */
  coalesceSec?: number
}
export const hookConfigSchema = z.object({
  template: z.string().max(4000).optional(),
  hmacHeader: z.string().regex(/^[A-Za-z0-9-]{1,100}$/).optional(),
  hmacSecret: z.string().max(500).optional(),
  filters: z.array(z.object({ path: z.string().min(1).max(200), op: z.enum(['eq', 'ne', 'contains', 'exists']), value: z.string().max(500).optional() })).max(20).optional(),
  dedupePath: z.string().max(200).optional(),
  coalesceSec: z.number().int().min(0).max(300).optional(),
})
export interface Delivery { at: number; outcome: Outcome; headers: Record<string, string>; body: string }
export type Outcome = 'accepted' | 'bad_signature' | 'filtered' | 'duplicate' | 'coalesced' | 'dropped'
interface Doc extends HookConfig { id: string; agentId: string; hmacSealed?: string; seen?: Record<string, number>; log?: Delivery[] }

export const DEDUPE_MS = 3_600_000
export const LOG_KEEP = 30
const SEEN_MAX = 200
const BODY_LOG_MAX = 2048
const coll = (ctx: Ctx) => ctx.store<Doc>('routinehooks')

const SECRET_HEADERS = /^(authorization|cookie|x-api-key|x-hub-signature.*|x-signature.*|.*token.*)$/i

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

/** Dotted path into {body, headers}; arrays by index. Undefined when missing. */
export function getPath(root: unknown, path: string): unknown {
  let v: unknown = root
  for (const k of path.split('.')) {
    if (v === null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, k)) return undefined
    v = (v as Record<string, unknown>)[k]
  }
  return v
}
const str = (v: unknown): string => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v))

export function render(template: string, root: unknown): string {
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, p: string) => str(getPath(root, p))).slice(0, PAYLOAD_MAX)
}
export function passes(filters: HookFilter[] | undefined, root: unknown): boolean {
  return (filters ?? []).every((f) => {
    const v = getPath(root, f.path)
    if (f.op === 'exists') return v !== undefined
    const s = str(v)
    return f.op === 'eq' ? s === (f.value ?? '') : f.op === 'ne' ? s !== (f.value ?? '') : s.includes(f.value ?? '')
  })
}
export function signatureOk(secret: string, raw: string, got: string | undefined): boolean {
  if (!got) return false
  const want = crypto.createHmac('sha256', secret).update(raw).digest()
  const have = Buffer.from(got.trim().replace(/^sha256=/i, ''), 'hex')
  return have.length === want.length && crypto.timingSafeEqual(have, want)
}

/** Coalescing buffers, per routine. In memory: a restart drops a pending batch (the window is at most 5 minutes). */
const batches = new Map<string, { texts: string[]; timer: NodeJS.Timeout }>()

export interface Verdict { outcome: Outcome; /** Text for the run; absent unless outcome is accepted. */ text?: string }

/** Decide what one delivery does and log it. `fire` receives the event text (now, or when a coalescing window closes). */
export function handleDelivery(ctx: Ctx, r: { id: string; agentId: string }, headers: Record<string, string>, raw: string, fire: (text: string) => boolean, now: number): Verdict {
  const doc = coll(ctx).get(r.id)
  const log = (outcome: Outcome, seen?: Record<string, number>): Verdict => {
    const safe: Record<string, string> = {}
    for (const [k, v] of Object.entries(headers)) if (!SECRET_HEADERS.test(k)) safe[k] = v.slice(0, 200)
    const entry: Delivery = { at: now, outcome, headers: safe, body: redactSecrets(raw).slice(0, BODY_LOG_MAX) }
    try { coll(ctx).put({ ...(doc ?? { id: r.id, agentId: r.agentId }), ...(seen ? { seen } : {}), log: [...(doc?.log ?? []), entry].slice(-LOG_KEEP) }) } catch { /* bookkeeping only */ }
    return { outcome }
  }
  if (doc?.hmacSealed && !signatureOk(open(ctx.cfg.dataRoot, doc.hmacSealed), raw, headers[(doc.hmacHeader || 'x-hub-signature-256').toLowerCase()])) return log('bad_signature')
  let body: unknown = raw
  try { body = JSON.parse(raw) } catch { /* plain text */ }
  const root = { body, headers }
  if (!passes(doc?.filters, root)) return log('filtered')
  let seen = doc?.seen
  if (doc?.dedupePath) {
    const key = str(getPath(root, doc.dedupePath))
    if (key) {
      const live = Object.fromEntries(Object.entries(seen ?? {}).filter(([, t]) => now - t < DEDUPE_MS))
      if (key in live) return log('duplicate')
      seen = Object.fromEntries(Object.entries({ ...live, [key]: now }).slice(-SEEN_MAX))
    }
  }
  const text = doc?.template ? render(doc.template, root) : cleanPayload(raw)
  if (doc?.coalesceSec) {
    const b = batches.get(r.id)
    if (b) { b.texts.push(text); return log('coalesced', seen) }
    const timer = setTimeout(() => { const t = batches.get(r.id); batches.delete(r.id); if (t) fire(t.texts.join('\n---\n').slice(0, PAYLOAD_MAX)) }, Math.min(doc.coalesceSec, 300) * 1000)
    timer.unref?.()
    batches.set(r.id, { texts: [text], timer })
    return log('accepted', seen)
  }
  if (!fire(text)) return log('dropped')
  return { ...log('accepted', seen), text }
}
