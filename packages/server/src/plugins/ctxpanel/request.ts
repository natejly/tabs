import type { ExactRequest } from '@grokbot/protocol'
import type { TurnRequest } from '../../claude.js'
import type { Ctx } from '../../ctx.js'

/** The last request of each chat, in memory only (a restart empties it; the next turn fills it). The newest 16 chats are kept. */
const MAX_CHATS = 16
const last = new WeakMap<Ctx, Map<string, { at: number; request: TurnRequest }>>()
export function remember(ctx: Ctx, sessionId: string, request: TurnRequest): void {
  const m = last.get(ctx) ?? (last.set(ctx, new Map()), last.get(ctx)!)
  m.delete(sessionId)
  m.set(sessionId, { at: Date.now(), request })
  while (m.size > MAX_CHATS) m.delete(m.keys().next().value!)
}
export const recall = (ctx: Ctx, sessionId: string) => last.get(ctx)?.get(sessionId)

/** Token shapes that must never show in a copied request, even if one slipped into a transcript. */
const TOKEN_SHAPES = [/sk-ant-[A-Za-z0-9_-]{16,}/g, /\b(?:sk|pk|rk)-[A-Za-z0-9]{20,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g]
const ENV_KEYS = /(?:API_?KEY|TOKEN|SECRET|PASSWORD)$/i

/** Replace vault secret values (all stored forms), the server's own API keys and token-shaped strings. Vault placeholders pass through. */
export function scrubText(ctx: Ctx, text: string): string {
  let out = ctx.vault?.scrubAll?.(text) ?? text
  for (const [k, v] of Object.entries(process.env)) if (v && v.length >= 12 && ENV_KEYS.test(k)) out = out.split(v).join('[redacted]')
  for (const re of TOKEN_SHAPES) out = out.replace(re, '[redacted]')
  return out
}

export const CUT = 2000
/** Display copy: long tool results and inline file data are cut (full=true keeps them), then everything is scrubbed. */
export function view(ctx: Ctx, req: TurnRequest, at: number, full = false): ExactRequest {
  let truncated = 0
  const cut = (s: string): string => (full || s.length <= CUT ? s : (truncated++, `${s.slice(0, CUT)}\n… [${s.length - CUT} more characters]`))
  const walk = (v: unknown, key = ''): unknown => {
    if (typeof v === 'string') return key === 'data' && v.length > 200 ? (truncated++, `[${v.length} characters of file data]`) : key === 'content' || key === 'text' ? cut(v) : v
    if (Array.isArray(v)) return v.map((x) => walk(x, key))
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]))
    return v
  }
  // Only tool results are cut: system blocks and the owner's own text stay whole.
  const messages = req.messages.map((m) => (typeof m.content === 'string' ? m : { ...m, content: m.content.map((b) => (b.type === 'tool_result' || b.type === 'image' || b.type === 'document' ? walk(b) : b)) }))
  const body = { model: req.model, system: req.system, tools: req.tools, messages }
  const clean = JSON.parse(scrubText(ctx, JSON.stringify(body))) as typeof body
  return { ...clean, truncated, at }
}
