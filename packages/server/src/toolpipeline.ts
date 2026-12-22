import type { AuthorizedBy, Initiator, Surface, Thumb, ToolStatus } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { OUTBOUND_SURFACE, WRITES_SURFACE, outboundOf } from './plugins/types.js'
import { ownerCtx } from './plugins/scope.js'
import { toolSurface, type Target, type ToolCtx, type ToolDef, type TurnState } from './tools/types.js'
import { redactSecrets, redactValue } from './redact.js'
import { eventLine } from './eventline.js'
import { HttpError, cap, errMsg, uid } from './util.js'
import { dangerHit, skipFloor, type SkipFloor } from './feel.js'

export const ENTRY_OUTPUT_MAX = 20_000
export const WIDGET_MAX_BYTES = 16_384
export const WIDGET_PER_CALL = 5
const FALLBACK_MAX = 600

/**
 * Is this call outbound (sends, shares or leaks data)? A plugin-listed tool is, unless `outboundIf` says this call is not;
 * a local web tool is only once something tainted the turn, and `taintGate` can clear calls that carry no data out.
 */
export const isOutbound = (def: ToolDef | undefined, listed: boolean, input: Record<string, unknown>, softTaint: boolean, c?: { ctx: Ctx; t: Target; turn: TurnState }): boolean =>
  (listed && (def?.outboundIf?.(input) ?? true)) || (!!def?.outboundWhenTainted && softTaint && (def.taintGate?.(input, c) ?? true))

/**
 * The approval decision for a gated call, as the loop makes it. 'plan' / 'decide': runs unasked. 'gate': goes to approvals.gate,
 * where `force` means the owner is asked whatever the surface mode says.
 */
export function gateDecision(f: { decide: boolean; hit: boolean; outbound: boolean; tainted: boolean; destructive: boolean; hard: boolean; planned: boolean; blocked: boolean; policy: string; floor?: boolean }): { kind: 'plan' | 'decide' | 'gate'; force: boolean } {
  const auto = f.decide && !f.hit && !f.outbound && !f.tainted && !f.destructive && !f.blocked && f.policy !== 'ask' && f.policy !== 'block' && !f.floor
  if (f.planned && !f.hard && !f.hit && !f.tainted && !f.destructive && !f.floor && f.policy !== 'ask' && !f.blocked && f.policy !== 'block') return { kind: 'plan', force: false }
  if (auto) return { kind: 'decide', force: false }
  return { kind: 'gate', force: f.tainted || f.policy === 'ask' || f.destructive || f.outbound || (f.planned && f.hard) || (f.decide && f.hit) || !!f.floor }
}

/** Tools that run only in the no-network sandbox and write only under versioned files: by built-in plugin id, then exact tool name (a same-named tool from another plugin is not covered). */
export const SANDBOX_AUTO: Record<string, readonly string[]> = { genui: ['deck_build', 'deck_render', 'deck_check', 'deck_view'], python: ['python_run'] }
export const sandboxAutoAllow = (tool: string, ownerPlugin: string | undefined, f: { outbound: boolean; destructive: boolean; policy: string; blocked: boolean; hit?: boolean; hard?: boolean }): boolean =>
  !!ownerPlugin && Object.hasOwn(SANDBOX_AUTO, ownerPlugin) && SANDBOX_AUTO[ownerPlugin]!.includes(tool) && !f.blocked && !f.hit && !f.hard && !f.outbound && !f.destructive && f.policy !== 'ask' && f.policy !== 'block'

/** The surface a tool_call card shows: its own, outbound, or writes. */
export const surfaceOf = (def: ToolDef | undefined, outbound: boolean, policy: string, input: Record<string, unknown> = {}): Surface | undefined =>
  toolSurface(def, input) ?? (outbound ? OUTBOUND_SURFACE : def?.write || policy === 'ask' ? WRITES_SURFACE : undefined)

/** The running card every tool call starts with. */
export const openCall = (ctx: Ctx, t: Pick<Target, 'tAgentId' | 'tSessionId' | 'author' | 'via'>, call: { toolUseId: string; name: string; surface?: Surface; input: unknown }): string => {
  // A call approved after a restart reuses the card it was waiting on (reading `reusableEntry` is a map lookup, empty in normal operation).
  const old = ctx.approvals.reusableEntry(call.toolUseId)
  if (old) { ctx.tx.update(old, { status: 'running', startedAt: Date.now(), input: redactValue(call.input), ...(call.surface ? { surface: call.surface } : {}) }); return old }
  return ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'tool_call', toolUseId: call.toolUseId, name: call.name, ...(call.surface ? { surface: call.surface } : {}), input: redactValue(call.input), status: 'running', startedAt: Date.now(), ...(t.via ? { via: t.via } : {}) }, t.author).entryId
}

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
export function closeCall(ctx: Ctx, entryId: string, agentId: string, a: { tool: string; input: unknown; auditRedact?: ToolDef['auditRedact']; surface?: Surface; authorizedBy?: AuthorizedBy; source: Initiator; status: ToolStatus; output: string; thumb?: Thumb; /** The tool's own `eventLine` hook. */ eventLine?: ToolDef['eventLine'] }): void {
  ctx.tx.update(entryId, { status: a.status, output: cap(redactSecrets(a.output), ENTRY_OUTPUT_MAX), outputTail: undefined, endedAt: Date.now(), ...(a.thumb ? { thumb: a.thumb } : {}) })
  ctx.audit.log('tool_call', agentId, { tool: a.tool, input: redactValue(a.input && typeof a.input === 'object' ? auditView(a.auditRedact, a.input as Record<string, unknown>) : a.input), surface: a.surface, authorizedBy: a.authorizedBy, status: a.status, outputSize: a.output.length, source: a.source })
  if (a.status !== 'done' || !a.eventLine) return
  let line: ReturnType<NonNullable<ToolDef['eventLine']>>
  try { line = a.eventLine((a.input && typeof a.input === 'object' ? a.input : {}) as Record<string, unknown>, a.output) } catch { return } // a plugin's line never fails the call
  const e = line && ctx.tx.get(entryId)
  if (e && line) eventLine(ctx, e.agentId, e.sessionId, line.text, { kind: line.kind })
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

/** Where a widget lives: the Target its tool calls run for (a card in a shared thread runs as the Bot that posted it). */
export function targetOf(ctx: Ctx, e: { agentId: string; sessionId: string; authorAgentId?: string }): Target {
  const agent = ctx.agents.get(e.authorAgentId ?? e.agentId)
  if (!agent) throw new HttpError(404, 'No such Bot')
  return { agent, tAgentId: e.agentId, tSessionId: e.sessionId, mSessionId: e.authorAgentId ? `${e.sessionId}:${e.authorAgentId}` : e.sessionId, ...(e.authorAgentId ? { author: e.authorAgentId } : {}) }
}

/**
 * Run one tool because the owner clicked: the same policy lookup, tool_call card and audit row as a model call.
 * `block` stops it (403). Ask and the taint guard are satisfied by the click itself; the tool's own stop (outbox hold) still applies.
 */
export async function runOwnerTool(ctx: Ctx, o: { t: Target; plugin: string; tool: string; input: Record<string, unknown>; trusted?: Record<string, unknown>; source?: Initiator; signal?: AbortSignal }): Promise<string> {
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
  const surface = surfaceOf(def, outboundOf(m).includes(o.tool), policy, o.input)
  const entryId = openCall(ctx, t, { toolUseId, name: o.tool, surface, input: o.input })
  const authorizedBy: AuthorizedBy = 'owner'
  let thumb: Thumb | undefined // the card keeps the still a tool attaches, as a model call's card does; the full images have no model to go to
  const fin = (status: ToolStatus, output: string) => closeCall(ctx, entryId, t.agent.id, { tool: o.tool, input: o.input, auditRedact: def.auditRedact, surface, authorizedBy, source, status, output, ...(thumb ? { thumb } : {}), eventLine: def.eventLine })
  try {
    const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source }
    const out = await def.run(o.input, {
      ctx: ownerCtx(ctx, o.plugin), t, signal: o.signal ?? new AbortController().signal, toolUseId, toolEntryId: entryId, authorizedBy, source, isChild: false, turn, tail() {}, trusted: o.trusted, attach(_images, th) { if (th) thumb = th },
      widget: widgetPoster(ctx, o.plugin, t, turn, toolUseId),
    })
    fin('done', out)
    return out
  } catch (e) {
    fin('error', errMsg(e))
    throw e
  }
}

const typeOk = (s: Record<string, unknown>, v: unknown): boolean => {
  if (Array.isArray(s.enum) && !s.enum.includes(v)) return false
  switch (s.type) {
    case 'string': return typeof v === 'string'
    case 'number': return typeof v === 'number' && Number.isFinite(v)
    case 'integer': return Number.isInteger(v)
    case 'boolean': return typeof v === 'boolean'
    case 'array': return Array.isArray(v) && (!s.items || v.every((x) => typeOk(s.items as Record<string, unknown>, x)))
    case 'object': return !!v && typeof v === 'object' && !Array.isArray(v)
    default: return true
  }
}

/**
 * Re-check an owner-EDITED input like model input (the plugin's `review.edit` only vets its own fields): every changed key is one of the tool's
 * `properties`, all `required` ones are present, types/enums match; then the tool's own `prepare` runs again so the card shows and `run`
 * gets what really happens. Throws HttpError(400) (the approval stays pending). Tools with a raw `inputSchema` (MCP) skip the schema part.
 */
export function recheckFor(ctx: Ctx, t: Target, turn: TurnState, def: ToolDef, signal: AbortSignal): (input: Record<string, unknown>, proposed: Record<string, unknown>) => Promise<Record<string, unknown>> {
  return async (input, proposed) => {
    if (!def.inputSchema) {
      for (const [k, v] of Object.entries(input)) {
        if (JSON.stringify(v) === JSON.stringify(proposed[k])) continue // only what the owner changed; the Bot's own input stands as the Bot sent it
        const s = def.properties[k] as Record<string, unknown> | undefined
        if (!s) throw new HttpError(400, `"${k}" is not an input of ${def.name}`)
        if (!typeOk(s, v)) throw new HttpError(400, `"${k}" has the wrong type`)
      }
      for (const k of def.required) if (input[k] === undefined) throw new HttpError(400, `"${k}" is required`)
    }
    try {
      return def.prepare ? await def.prepare(input, { ctx, t, turn, signal }) : input
    } catch (e) {
      throw e instanceof HttpError ? e : new HttpError(400, errMsg(e))
    }
  }
}

export const UNDO_TTL_MS = 30 * 60_000
const UNDO_NOTE = '\n(Undo available for 30 min.)'

/** Keep a reversible call's inverse on its card. Returns the line the model's tool result should end with ('' when nothing is undoable). */
export function recordUndo(ctx: Ctx, entryId: string, agentId: string, plugin: string | undefined, def: ToolDef, call: { input: Record<string, unknown>; output: string; t: Target }): string {
  let rec: ReturnType<NonNullable<ToolDef['undo']>>
  try { rec = plugin ? def.undo?.(call.input, call.output, { ctx, t: call.t }) : undefined } catch { return '' } // a bad inverse never fails the call
  if (!rec || !plugin) return ''
  ctx.tx.update(entryId, { undo: { label: rec.label, expiresAt: Date.now() + UNDO_TTL_MS, plugin, tool: rec.tool, input: rec.input } })
  ctx.audit.log('tool_undoable', agentId, { entryId, tool: def.name, undo: rec.tool, label: rec.label })
  return UNDO_NOTE
}

/** Run the stored inverse of a tool_call card once, as an audited owner click. */
export async function undoCall(ctx: Ctx, entryId: string): Promise<string> {
  const e = ctx.tx.get(entryId)
  if (!e || e.body.kind !== 'tool_call' || !e.body.undo) throw new HttpError(404, 'Nothing to undo')
  const u = e.body.undo
  if (u.done) throw new HttpError(409, 'Already undone')
  if (Date.now() > u.expiresAt) throw new HttpError(410, 'The undo window has passed')
  ctx.tx.update(entryId, { undo: { ...u, done: true } }) // claim first so a double click cannot run it twice
  try {
    const out = await runOwnerTool(ctx, { t: targetOf(ctx, e), plugin: u.plugin, tool: u.tool, input: u.input })
    ctx.audit.log('tool_undone', e.agentId, { entryId, tool: e.body.name, undo: u.tool, label: u.label })
    return out
  } catch (err) {
    ctx.tx.update(entryId, { undo: { ...u, done: false } })
    throw err
  }
}

/** The one place a task grant's limits live, so the loop and a tool that gates its own steps can't drift. */
export const taskGrantLimits = (f: { tainted: boolean; hit: boolean; floor: boolean; policy: string; blocked: boolean; vault: boolean; source?: string }): boolean =>
  !f.tainted && !f.hit && !f.floor && f.policy !== 'ask' && f.policy !== 'block' && !f.blocked && !f.vault && (f.source === 'user' || f.source === 'task')

/** Whether a task grant may waive the card for a tool that gates its own steps (browse). Auto and auto-review decide by classifier, never by grant. */
export function taskGrantOk(ctx: Ctx, o: { t: Target; owner: string; names: string[]; surface: Surface; input: Record<string, unknown>; source?: Initiator; tainted: boolean }): boolean {
  const agent = ctx.agents.get(o.t.agent.id) ?? o.t.agent
  const mode = ctx.settings.modeFor(agent, o.surface), danger = ctx.settings.get().assistant.danger
  if (ctx.settings.autoFor(agent) || mode === 'auto-review') return false
  return o.names.every((n) => taskGrantLimits({ tainted: o.tainted, hit: !!dangerHit(n, o.input, danger), floor: !!(skipFloor(n, o.input) ?? pluginFloor(ctx, o.owner, n)), policy: ctx.plugins.policy(o.owner, n), blocked: mode === 'blocked', vault: false, source: o.source }))
}

/** The owning plugin's extra Skip floor for a tool (first `risk.floors` entry). Judged after the kernel's skipFloor, so it can only add a floor. */
export const pluginFloor = (ctx: Ctx, owner: string | undefined, tool: string): SkipFloor | undefined => (owner ? ctx.plugins.get(owner)?.risk?.floors?.[tool]?.[0] : undefined)

/**
 * Gate checks that used to match tool NAMES, now read the declared surface. cursor/codex also declare host_shell but were never
 * part of the box-only refusal or Auto's blanket vet (approvaltable.golden.json), so those two also require the Mac plugin as owner.
 * Static (string) surfaces only: this runs before the input is validated.
 */
export const isMacHostTool = (def: Pick<ToolDef, 'surface'> | undefined, owner: string | undefined): boolean => owner === 'mac' && typeof def?.surface === 'string' && def.surface.startsWith('host_')
/** A tool whose gate surface is on the owner's Mac: one Mac approval per chat (macChat) and the E9 re-ask. Every built-in host_* surface (mac, cursor, codex) is a Mac tool. A function-valued surface can't be boot-checked, so the owner must also declare host_shell. */
export const onMacSurface = (ctx: Ctx, owner: string | undefined, gateSurface: string | undefined): boolean => !!gateSurface?.startsWith('host_') && !!owner && !!ctx.plugins.get(owner)?.capabilities?.includes('host_shell')
