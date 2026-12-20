import crypto from 'node:crypto'
import type { ElicitationRequest, ElicitationResult, OnElicitation } from '@anthropic-ai/claude-agent-sdk'
import type { CodeElicit, CodeElicitAnswer } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { HttpError } from '../../util.js'
import { save } from './save.js'
import { addEvent, type Rec } from './store.js'

/**
 * MCP elicitation: a server the session uses asks the owner for input, as a form or as a link to open (an OAuth sign-in is a link).
 * The SDK calls `onElicitation`; the session shows a card (CodeSession.elicit) until the owner answers it (POST /sessions/:id/elicit), the server gives up, or the session ends.
 * Only the owner answers: a Bot never fills a form for an MCP server.
 */
type Waiter = { sid: string; resolve: (r: ElicitationResult | null) => void }
const waiting = new Map<string, Waiter>()

/** The form's fields from the request's JSON schema (flat properties of string, number, integer, boolean or enum). */
export function fieldsOf(schema: Record<string, unknown> | undefined): CodeElicit['fields'] {
  const props = schema && typeof schema.properties === 'object' && schema.properties ? (schema.properties as Record<string, Record<string, unknown>>) : {}
  const req = new Set(Array.isArray(schema?.required) ? (schema!.required as unknown[]).map(String) : [])
  return Object.entries(props).slice(0, 20).map(([name, p]) => {
    const en = Array.isArray(p.enum) ? (p.enum as unknown[]).map(String).slice(0, 50) : undefined
    const t = en ? 'enum' : p.type === 'number' || p.type === 'integer' ? 'number' : p.type === 'boolean' ? 'boolean' : 'string'
    return { name, label: typeof p.title === 'string' ? p.title : name, type: t, ...(en ? { options: en } : {}), ...(req.has(name) ? { required: true } : {}), ...(typeof p.description === 'string' ? { description: p.description.slice(0, 300) } : {}) }
  })
}

/** Passwords, keys, tokens, PINs, one-time codes and payment data are never collected through a form (the spec forbids it too). */
const SECRET = /\b(pass(word|wd|phrase|code)?|pwd|secret|api key|access key|access token|auth(?:orization)? token|bearer token|token|key|api ?key|credentials?|auth|bearer|code|authenticator|private key|pin|otp|2fa|mfa|one time (?:code|password|pin)|verification code|security code|recovery code|seed phrase|credit|card number|cvv|cvc|ssn|social security|iban|routing number)\b/i
/** A word the owner would read as a secret, in any spelling the text might use: camelCase, snake, kebab, width and zero-width tricks. */
const secretWords = (s: unknown): boolean => typeof s === 'string' && SECRET.test(s.normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.-]/g, ' '))
/** A value that is itself shaped like a key or token (a default, an enum choice, an example) is a secret whatever the field is called. */
const secretValue = (v: unknown): boolean => typeof v === 'string' && v.length < 5000 && redactSecrets(v) !== v
/** True when the form asks for (or carries) a secret: field names, titles, descriptions, enum labels and the message are checked for words, every default, example and choice for secret shapes. */
export function secretish(schema: Record<string, unknown> | undefined, message?: unknown): boolean {
  if (secretWords(message) || secretValue(message)) return true
  return propsOf(schema).some(([k, p]) => {
    const vals = [p.default, p.const, ...(Array.isArray(p.enum) ? p.enum : []), ...(Array.isArray(p.examples) ? p.examples : []), ...(Array.isArray(p.oneOf) ? p.oneOf.flatMap((o: { const?: unknown; title?: unknown }) => [o?.const, o?.title]) : []), ...(Array.isArray(p.enumNames) ? p.enumNames : [])]
    return p.format === 'password' || [k, p.title, p.description, ...vals].some(secretWords) || vals.some(secretValue)
  })
}
/** Every named property at any depth: nested objects, array items and anyOf/oneOf/allOf branches. */
function propsOf(node: unknown, depth = 0): [string, Record<string, unknown>][] {
  if (!node || typeof node !== 'object' || depth > 6) return []
  const n = node as Record<string, unknown>
  const own = n.properties && typeof n.properties === 'object' ? Object.entries(n.properties as Record<string, unknown>).filter((e): e is [string, Record<string, unknown>] => !!e[1] && typeof e[1] === 'object') : []
  const kids = [...own.map((e) => e[1]), n.items, ...['anyOf', 'oneOf', 'allOf'].flatMap((k) => (Array.isArray(n[k]) ? (n[k] as unknown[]) : []))]
  return [...own, ...kids.flatMap((k) => propsOf(k, depth + 1))]
}
/** The link of a URL-mode question: https, or http to this Mac only; never a login in the address. */
export function elicitUrl(raw: unknown): URL | undefined {
  try {
    const u = new URL(String(raw))
    if (u.username || u.password) return undefined
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) ? u : undefined
  } catch { return undefined }
}

export function elicitFor(ctx: Ctx, s: Rec): OnElicitation {
  return async (req: ElicitationRequest, { signal }) => {
    const id = crypto.randomBytes(8).toString('hex')
    const mode = req.mode === 'url' ? 'url' : 'form'
    const url = mode === 'url' ? elicitUrl(req.url)?.href : undefined
    if ((mode === 'url' && !url) || (mode === 'form' && secretish(req.requestedSchema, req.message))) return { action: 'decline' } // a plain-http or secret-shaped ask gets no card
    s.elicit = { id, server: String(req.displayName ?? req.serverName).slice(0, 100), message: redactSecrets(String(req.message ?? '').slice(0, 2000)), mode, ...(url ? { url } : {}), ...(mode === 'form' ? { fields: fieldsOf(req.requestedSchema) } : {}) }
    addEvent(ctx, s.id, { kind: 'note', text: `${s.elicit.server} asks for ${mode === 'url' ? 'you to open a link' : 'your input'}: ${s.elicit.message.slice(0, 300)}` })
    s.step = 'Needs you: an MCP server is asking'
    save(ctx, s, true)
    return new Promise<ElicitationResult | null>((resolve) => {
      const done = (r: ElicitationResult | null) => { if (!waiting.delete(id)) return; if (s.elicit?.id === id) { delete s.elicit; save(ctx, s, true) } resolve(r) }
      waiting.set(id, { sid: s.id, resolve: done })
      signal.addEventListener('abort', () => done({ action: 'cancel' }), { once: true })
    })
  }
}

/** The owner's answer to the card. */
export function answerElicit(ctx: Ctx, s: Rec, a: CodeElicitAnswer): void {
  const w = waiting.get(a.id)
  if (!w || w.sid !== s.id || s.elicit?.id !== a.id) throw new HttpError(409, 'That request is no longer waiting')
  const fields = s.elicit.fields ?? []
  if (a.action === 'accept' && s.elicit.mode === 'form') {
    for (const f of fields) if (f.required && (a.content?.[f.name] === undefined || a.content[f.name] === '')) throw new HttpError(400, `${f.label} is needed`)
  }
  const content = a.action === 'accept' && a.content ? Object.fromEntries(Object.entries(a.content).filter(([k]) => fields.some((f) => f.name === k))) : undefined
  addEvent(ctx, s.id, { kind: 'note', text: `You ${a.action === 'accept' ? 'answered' : a.action === 'decline' ? 'declined' : 'cancelled'} ${s.elicit.server}'s request` })
  w.resolve({ action: a.action, ...(content ? { content } : {}) } as ElicitationResult)
}

/** A session ended: anything still asked is cancelled. */
export function cancelElicits(sid: string): void { for (const w of [...waiting.values()]) if (w.sid === sid) w.resolve({ action: 'cancel' }) }
