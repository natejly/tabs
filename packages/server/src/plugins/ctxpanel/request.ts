import type { ExactRequest } from '@boathouse/protocol'
import type { TurnRequest } from '../../claude.js'
import fs from 'node:fs'
import path from 'node:path'
import { PROVIDER_IDS, SECRET_ENV_NAME } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { resolveKey } from '../../providers/keys.js'
import { CtxWeakMap } from '../../rawctx.js'

/** The last request of each chat, in memory only (a restart empties it; the next turn fills it). The newest 16 chats are kept. */
const MAX_CHATS = 16
const MAX_BYTES = 4_000_000 // one stored request; older messages are dropped past this
type Kept = { at: number; agentId: string; request: TurnRequest }
const last = new CtxWeakMap<Map<string, Kept>>()
export function remember(ctx: Ctx, sessionId: string, request: TurnRequest, agentId = ''): void {
  const m = last.get(ctx) ?? (last.set(ctx, new Map()), last.get(ctx)!)
  // Keep only what the view needs (never the abort signal or other fields), and cap the size.
  const kept: TurnRequest = { model: request.model, system: request.system, tools: request.tools, effort: request.effort, messages: request.messages }
  let size = JSON.stringify(kept).length
  if (size > MAX_BYTES) {
    const msgs = [...kept.messages]
    // ponytail: drops oldest messages whole; the newest one always stays
    while (msgs.length > 1 && size > MAX_BYTES) size -= JSON.stringify(msgs.shift()).length
    kept.messages = msgs
  }
  m.delete(sessionId)
  m.set(sessionId, { at: Date.now(), agentId, request: kept })
  while (m.size > MAX_CHATS) m.delete(m.keys().next().value!)
}
/** Free a deleted Bot's stored requests. */
export function forget(ctx: Ctx, agentId: string): void {
  const m = last.get(ctx)
  if (m) for (const [k, v] of m) if (v.agentId === agentId) m.delete(k)
}
export const recall = (ctx: Ctx, sessionId: string) => last.get(ctx)?.get(sessionId)

/** Token shapes that must never show in a copied request, even if one slipped into a transcript. */
const TOKEN_SHAPES = [/sk-ant-[A-Za-z0-9_-]{16,}/g, /\b(?:sk|pk|rk)-[A-Za-z0-9]{20,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, /\bya29\.[A-Za-z0-9_-]{20,}/g, /\b(?:Proxy-)?Authorization["']?\s*[:=]\s*["']?[^\\"'\n]{8,}/gi, /\b(?:Set-)?Cookie["']?\s*[:=]\s*["']?[^\\"'\n]{8,}/gi, /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g]

/** Provider API keys (saved or from .env) and the owner token. */
function secretValues(ctx: Ctx): string[] {
  const v: (string | undefined)[] = PROVIDER_IDS.map((p) => { try { return resolveKey(ctx, p)?.key } catch { return undefined } })
  try { v.push(JSON.parse(fs.readFileSync(path.join(ctx.cfg.dataRoot, 'server.json'), 'utf8')).token) } catch { /* no token file */ }
  return v.filter((x): x is string => typeof x === 'string' && x.length >= 12)
}

/** Replace vault secret values (all stored forms), the server's own API keys and token-shaped strings. Vault placeholders pass through. */
export function scrubText(ctx: Ctx, text: string): string {
  let out = ctx.vault?.scrubAll?.(text) ?? text
  for (const [k, v] of Object.entries(process.env)) if (v && v.length >= 12 && SECRET_ENV_NAME.test(k)) out = out.split(v).join('[redacted]')
  for (const v of secretValues(ctx)) out = out.split(v).join('[redacted]')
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
  return { ...clean, ...(req.effort ? { effort: req.effort } : {}), truncated, at }
}
