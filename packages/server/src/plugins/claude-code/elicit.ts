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

export function elicitFor(ctx: Ctx, s: Rec): OnElicitation {
  return async (req: ElicitationRequest, { signal }) => {
    const id = crypto.randomBytes(8).toString('hex')
    const mode = req.mode === 'url' ? 'url' : 'form'
    const url = mode === 'url' && typeof req.url === 'string' && /^https?:\/\//.test(req.url) ? req.url : undefined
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
