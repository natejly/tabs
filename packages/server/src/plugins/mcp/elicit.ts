import type { ElicitRequest, ElicitResult } from '@modelcontextprotocol/sdk/types.js'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { CtxWeakMap } from '../../rawctx.js'
import { redactSecrets } from '../../redact.js'
import type { ToolCtx } from '../../tools/types.js'
import { HttpError } from '../../util.js'
import { fieldsOf } from '../claude-code/elicit.js'
import type { WidgetType } from '../types.js'

/**
 * MCP elicitation (form and URL): a server asks the owner for input in the middle of a tool call. It becomes a card in the chat that
 * ran the call; the owner's answer goes straight back to the server and is never stored on the card or shown to the model.
 * Wire details live in `ask()` only: the 2026-07-28 revision delivers the same question another way (PROTOCOLS.md 1b).
 */
export const ELICIT = 'mcp.elicit'
/** Tunable for tests: how long a question waits for the owner. */
export const elicitLimits = { waitMs: 5 * 60_000 }

type Fields = NonNullable<ReturnType<typeof fieldsOf>>
interface Data { server: string; message: string; mode: 'form' | 'url'; url?: string; host?: string; fields?: Fields }
interface Waiter { fields: Fields; mode: 'form' | 'url'; server: string; resolve(r: ElicitResult): void }
const waiting = new Map<string, Waiter>()

/** The tool calls in flight per server: a question is shown in the newest one's chat (ponytail: with concurrent calls on one server it may land in the wrong chat). */
const calls = new CtxWeakMap<Map<string, ToolCtx[]>>()
export async function withCall<T>(ctx: Ctx, id: string, c: ToolCtx, fn: () => Promise<T>): Promise<T> {
  let m = calls.get(ctx)
  if (!m) calls.set(ctx, (m = new Map()))
  const list = m.get(id) ?? []
  m.set(id, list)
  list.push(c)
  try { return await fn() } finally { list.splice(list.indexOf(c), 1) }
}

/** Passwords, keys and payment data are never collected through a form (the spec forbids it too). */
const SECRET = /\b(pass(word|phrase|code)?|pwd|secret|api key|access token|auth token|private key|credit|card number|cvv|cvc|ssn|social security|iban|routing number)\b/i
const secretish = (schema: Record<string, unknown> | undefined): boolean => {
  const props = schema && typeof schema.properties === 'object' && schema.properties ? (schema.properties as Record<string, Record<string, unknown>>) : {}
  return Object.entries(props).some(([k, p]) => p?.format === 'password' || SECRET.test(`${k} ${p?.title ?? ''} ${p?.description ?? ''}`.replace(/[_-]/g, ' ')))
}

/** Titled enums (`oneOf` of consts) become plain enums so the shared field parser sees them; the const is what goes back. */
const flat = (schema: Record<string, unknown> | undefined): Record<string, unknown> | undefined => {
  const props = schema?.properties as Record<string, Record<string, unknown>> | undefined
  if (!props || typeof props !== 'object') return schema
  return { ...schema, properties: Object.fromEntries(Object.entries(props).map(([k, p]) => [k, Array.isArray(p?.oneOf) && p.oneOf.every((o: { const?: unknown }) => o && o.const !== undefined) ? { ...p, enum: p.oneOf.map((o: { const: unknown }) => o.const) } : p])) }
}

const finish = (ctx: Ctx, entryId: string, note: string): void => { try { ctx.tx.update(entryId, { state: 'done', note } as never) } catch { /* the chat is gone */ } }

/** The client's `elicitation/create` handler for server `id`. */
export function elicitHandler(ctx: Ctx, id: string, name: () => string) {
  return async (req: ElicitRequest, extra: { signal: AbortSignal }): Promise<ElicitResult> => {
    const p = req.params as { mode?: string; message?: string; requestedSchema?: Record<string, unknown>; url?: string }
    const server = name()
    const call = calls.get(ctx)?.get(id)?.at(-1)
    if (!call || call.signal.aborted) { log.warn('mcp', `[mcp] ${server} asked a question with no tool call waiting: cancelled`); return { action: 'cancel' } }
    const url = p.mode === 'url' ? (() => { try { const u = new URL(String(p.url)); return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u : undefined } catch { return undefined } })() : undefined
    if (p.mode === 'url' && !url) { log.warn('mcp', `[mcp] ${server} sent a link that is not a plain web address: declined`); return { action: 'decline' } }
    if (p.mode !== 'url' && secretish(p.requestedSchema)) {
      ctx.audit.log('mcp_elicit_refused', call.t.tAgentId, { server: id, reason: 'asks for a secret' })
      log.warn('mcp', `[mcp] ${server} asked a form for a password, key or payment data: declined`)
      return { action: 'decline' }
    }
    const data: Data = { server: server.slice(0, 100), message: redactSecrets(String(p.message ?? '').slice(0, 2000)), mode: url ? 'url' : 'form', ...(url ? { url: url.href.slice(0, 2000), host: url.host } : { fields: fieldsOf(flat(p.requestedSchema)) }) }
    const entryId = call.widget(ELICIT, data, `${data.server} is asking the owner a question. The answer goes to that server, not to you.`)
    if (!entryId) return { action: 'cancel' }
    ctx.audit.log('mcp_elicit', call.t.tAgentId, { server: id, mode: data.mode, ...(url ? { host: url.host } : {}) })
    return new Promise<ElicitResult>((resolve) => {
      const end = (r: ElicitResult, note: string) => { if (!waiting.delete(entryId)) return; clearTimeout(timer); finish(ctx, entryId, note); resolve(r) }
      const timer = setTimeout(() => end({ action: 'cancel' }, 'Timed out'), elicitLimits.waitMs)
      waiting.set(entryId, { fields: data.fields ?? [], mode: data.mode, server: id, resolve: (r) => end(r, r.action === 'accept' ? (data.mode === 'url' ? 'Opened the link' : 'Answered') : r.action === 'decline' ? 'Declined' : 'Cancelled') })
      for (const s of [call.signal, extra.signal]) s.addEventListener('abort', () => end({ action: 'cancel' }, 'Cancelled'), { once: true })
      if (call.signal.aborted || extra.signal.aborted) end({ action: 'cancel' }, 'Cancelled')
    })
  }
}

const parse = (v: unknown): Data => {
  const d = v as Data
  if (!d || typeof d !== 'object' || typeof d.server !== 'string' || (d.mode !== 'form' && d.mode !== 'url')) throw new Error('Not an elicitation card')
  return d
}

/** Checks the owner's answer against the fields the card showed; only those fields go back. */
function contentOf(fields: Fields, raw: unknown): Record<string, string | number | boolean> {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: Record<string, string | number | boolean> = {}
  for (const f of fields) {
    const x = v[f.name]
    if (x === undefined || x === '') { if (f.required) throw new HttpError(400, `${f.label} is needed`); continue }
    if (f.type === 'boolean' ? typeof x !== 'boolean' : f.type === 'number' ? typeof x !== 'number' || !Number.isFinite(x) : typeof x !== 'string' || x.length > 2000 || (f.type === 'enum' && !f.options?.includes(x))) throw new HttpError(400, `${f.label} is not valid`)
    out[f.name] = x as string | number | boolean
  }
  return out
}

const end = (action: 'accept' | 'decline' | 'cancel') => ({
  ownerOnly: true,
  input: action === 'accept' ? { values: { type: 'string' as const, max: 8000 } } : undefined,
  async run(_ctx: Ctx, w: { entryId: string; body: { data: unknown } }, input: Record<string, unknown>) {
    const k = waiting.get(w.entryId)
    if (!k) return { state: 'failed' as const, note: 'No longer waiting' }
    const content = action === 'accept' && k.mode === 'form' ? contentOf(k.fields, input.values ? JSON.parse(String(input.values)) : {}) : undefined
    k.resolve({ action, ...(content ? { content } : {}) })
    return {} // the waiter settles the card
  },
})

export const elicitWidgets: Record<string, WidgetType> = { [ELICIT]: { parse, actions: { answer: end('accept'), decline: end('decline'), cancel: end('cancel') } } }

/** A server is closed or removed: whatever it still asks is cancelled. */
export function cancelElicits(id: string): void { for (const k of [...waiting.values()]) if (k.server === id) k.resolve({ action: 'cancel' }) }
