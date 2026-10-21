import type { AuthorizedBy, Initiator, Surface, Thumb, ToolStatus } from '@grokbot/protocol'
import type { Ctx } from './ctx.js'
import { OUTBOUND_SURFACE, WRITES_SURFACE } from './plugins/types.js'
import { toolSurface, type Target, type ToolCtx, type ToolDef, type TurnState } from './tools/types.js'
import { HttpError, cap, errMsg, uid } from './util.js'

export const ENTRY_OUTPUT_MAX = 20_000
export const WIDGET_MAX_BYTES = 16_384
export const WIDGET_PER_CALL = 5
const FALLBACK_MAX = 600

/** The surface a tool_call card shows: its own, outbound, or writes. */
export const surfaceOf = (def: ToolDef | undefined, outbound: boolean, policy: string, input: Record<string, unknown> = {}): Surface | undefined =>
  toolSurface(def, input) ?? (outbound ? OUTBOUND_SURFACE : def?.write || policy === 'ask' ? WRITES_SURFACE : undefined)

/** The running card every tool call starts with. */
export const openCall = (ctx: Ctx, t: Pick<Target, 'tAgentId' | 'tSessionId' | 'author'>, call: { toolUseId: string; name: string; surface?: Surface; input: unknown }): string =>
  ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'tool_call', toolUseId: call.toolUseId, name: call.name, ...(call.surface ? { surface: call.surface } : {}), input: call.input, status: 'running', startedAt: Date.now() }, t.author).entryId

/** What the audit log keeps of a tool input: the input itself, with each `redact`ed field swapped for its length (`textChars`). Never drops anything else. */
export function auditView(redact: readonly string[] | undefined, input: Record<string, unknown>): Record<string, unknown> {
  if (!redact?.length) return input
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input)) {
    if (redact.includes(k)) out[`${k}Chars`] = typeof v === 'string' ? v.length : 0
    else out[k] = v
  }
  return out
}

/** Close the card and write the audit row (the one place both the model loop and widget clicks finish a tool call). */
export function closeCall(ctx: Ctx, entryId: string, agentId: string, a: { tool: string; input: unknown; surface?: Surface; authorizedBy?: AuthorizedBy; source: Initiator; status: ToolStatus; output: string; thumb?: Thumb; auditRedact?: ToolDef['auditRedact'] }): void {
  ctx.tx.update(entryId, { status: a.status, output: cap(a.output, ENTRY_OUTPUT_MAX), outputTail: undefined, endedAt: Date.now(), ...(a.thumb ? { thumb: a.thumb } : {}) })
  ctx.audit.log('tool_call', agentId, { tool: a.tool, input: a.input && typeof a.input === 'object' ? auditView(a.auditRedact, a.input as Record<string, unknown>) : a.input, surface: a.surface, authorizedBy: a.authorizedBy, status: a.status, outputSize: a.output.length, source: a.source })
}

/** `ToolCtx.widget` for one tool call: declared type, parsed data, 16 KB, 5 per call, nothing on quiet turns. */
export function widgetPoster(ctx: Ctx, pluginId: string | undefined, t: Target, turn: TurnState, toolUseId: string): ToolCtx['widget'] {
  let posted = 0
  return (type, data, fallback) => {
    if (turn.quiet) return ''
    const wt = pluginId ? ctx.plugins.get(pluginId)?.widgets?.[type] : undefined
    if (!pluginId || !wt) throw new Error(`widget type "${type}" is not declared by ${pluginId ?? 'this plugin'}`)
    const parsed = wt.parse(data)
    if (posted >= WIDGET_PER_CALL || Buffer.byteLength(JSON.stringify(parsed)) > WIDGET_MAX_BYTES) return ''
    posted++
    return ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'widget', pluginId, type, data: parsed, fallback: fallback.slice(0, FALLBACK_MAX), state: 'active', toolUseId }, t.author).entryId
  }
}

/** Where a widget lives: the Target its tool calls run for (a room card runs as the member that posted it). */
export function targetOf(ctx: Ctx, e: { agentId: string; sessionId: string; authorAgentId?: string }): Target {
  const agent = ctx.agents.get(e.authorAgentId ?? e.agentId)
  if (!agent) throw new HttpError(404, 'No such Bot')
  return { agent, tAgentId: e.agentId, tSessionId: e.sessionId, mSessionId: e.authorAgentId ? `${e.sessionId}:${e.authorAgentId}` : e.sessionId, ...(e.authorAgentId ? { author: e.authorAgentId } : {}) }
}

/**
 * Run one tool because the owner clicked: the same policy lookup, tool_call card and audit row as a model call.
 * `block` stops it (403). Ask and the taint guard are satisfied by the click itself; the tool's own stop (outbox hold) still applies.
 */
export async function runOwnerTool(ctx: Ctx, o: { t: Target; plugin: string; tool: string; input: Record<string, unknown>; source?: Initiator; signal?: AbortSignal }): Promise<string> {
  const m = ctx.plugins.get(o.plugin)
  const def = m?.tools.find((d) => d.name === o.tool)
  if (!m || !def) throw new HttpError(404, `No such tool "${o.tool}"`)
  // Owner clicks never resolve {{vault:...}}: only host/box/vault tools opt in, and no widget plugin owns one. Fail closed if that changes.
  if (def.vault) throw new HttpError(403, 'Tools that use saved secrets cannot run from a card')
  const policy = ctx.plugins.policy(o.plugin, o.tool)
  if (policy === 'block') throw new HttpError(403, 'Blocked in Apps')
  if (ctx.settings.get().halted) throw new HttpError(403, 'Everything is halted')
  const { t } = o
  const source = o.source ?? 'user'
  const toolUseId = uid()
  const surface = surfaceOf(def, m.outbound.includes(o.tool), policy, o.input)
  const entryId = openCall(ctx, t, { toolUseId, name: o.tool, surface, input: o.input })
  const authorizedBy: AuthorizedBy = 'owner'
  const fin = (status: ToolStatus, output: string) => closeCall(ctx, entryId, t.agent.id, { auditRedact: def.auditRedact, tool: o.tool, input: o.input, surface, authorizedBy, source, status, output })
  try {
    const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source }
    const out = await def.run(o.input, {
      ctx, t, signal: o.signal ?? new AbortController().signal, toolUseId, toolEntryId: entryId, authorizedBy, source, isChild: false, turn, tail() {}, attach() {},
      widget: widgetPoster(ctx, o.plugin, t, turn, toolUseId),
    })
    fin('done', out)
    return out
  } catch (e) {
    fin('error', errMsg(e))
    throw e
  }
}
