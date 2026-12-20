import type { Query } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { errMsg, uid } from '../../util.js'
import { resultOf, uiOf, viewOf, type AppView, type UiMeta } from '../mcp/app.js'
import { addEvent } from './store.js'

/**
 * MCP Apps inside Claude Code sessions (PROTOCOLS MCPAPPS-2). The CLI owns the MCP connection, so the view comes from the SDK's `readMcpResource` and an
 * app-initiated tool call goes back through the control channel's raw `mcp_call`, after the session's own approval card. The frame, its CSP and the bridge are the
 * Bot-chat ones (plugins/mcp/app.ts, McpAppCard): nothing here forks them.
 */
export interface SessApp { id: string; sessionId: string; server: string; tool: string; title: string; input: Record<string, unknown>; result: ReturnType<typeof resultOf>; view: AppView; at: number }
interface Use { name: string; input: Record<string, unknown> }
export type Raw = { request?(r: Record<string, unknown>): Promise<{ response?: unknown }>; mcpServerStatus?: Query['mcpServerStatus']; readMcpResource?: Query['readMcpResource'] }

const KEEP = 20
const uses = new WeakMap<object, Map<string, Use>>()
export const apps = (ctx: Ctx) => ctx.store<SessApp>('cc_mcp_apps')
const norm = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, '_')
export const fullName = (server: string, tool: string): string => `mcp__${norm(server)}__${tool}`

/** Every tool of the session's connected servers that links a `ui://` view, by the `mcp__server__tool` name the CLI uses. */
export async function uiTools(q: object): Promise<Map<string, UiMeta & { server: string; tool: string }>> {
  const out = new Map<string, UiMeta & { server: string; tool: string }>()
  const st = await (q as Raw).mcpServerStatus?.().catch(() => undefined)
  for (const s of st ?? []) for (const t of s.tools ?? []) { const ui = uiOf(t._meta); if (ui) out.set(fullName(s.name, t.name), { ...ui, server: s.name, tool: t.name }) }
  return out
}

/** The runner calls this for every tool_use: only `mcp__` calls are remembered. */
export function noteUse(q: object, id: string, name: string, input: unknown): void {
  if (!name.startsWith('mcp__')) return
  let m = uses.get(q)
  if (!m) uses.set(q, (m = new Map()))
  m.set(id, { name, input: input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {} })
  if (m.size > 200) m.delete(m.keys().next().value!)
}

/** The runner calls this for every tool_result: a call to a tool with a `ui://` view stores the view and posts a `mcp_app` row. Never throws. */
export async function onResult(ctx: Ctx, sessionId: string, q: object, toolUseId: string, content: unknown, isError: boolean): Promise<void> {
  const use = uses.get(q)?.get(toolUseId)
  if (!use || isError) return
  try {
    const t = (await uiTools(q)).get(use.name)
    if (!t) return
    const r = await (q as Raw).readMcpResource?.(t.server, t.resourceUri)
    const view = viewOf(r?.contents.find((c) => c.uri === t.resourceUri) ?? r?.contents[0])
    if (!view) return
    const rec: SessApp = { id: uid(), sessionId, server: t.server, tool: t.tool, title: `${t.server}: ${t.tool}`, input: JSON.parse(JSON.stringify(use.input)), result: resultOf({ content: Array.isArray(content) ? content : typeof content === 'string' ? [{ type: 'text', text: content }] : [] }), view, at: Date.now() }
    const coll = apps(ctx)
    coll.put(rec)
    const mine = coll.list().filter((a) => a.sessionId === sessionId)
    for (const old of mine.slice(0, Math.max(0, mine.length - KEEP))) coll.del(old.id)
    addEvent(ctx, sessionId, { kind: 'mcp_app', ref: rec.id, title: rec.title, toolUseId })
  } catch (e) { log.warn('claude-code', `[claude-code] no app view for ${use.name}: ${errMsg(e)}`) }
}

