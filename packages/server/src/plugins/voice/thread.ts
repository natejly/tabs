import { takeSpoken, type Agent, type VoiceModelMode } from '@boathouse/protocol'
import type { Msg, ToolParam } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { cachedModels } from '../../providers/keys.js'
import { providerOf } from '../../providers/models.js'
import { log } from '../../log.js'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import type { Target, ToolDef, TurnState } from '../../tools/types.js'
import { uid } from '../../util.js'
import { routeVoiceModel } from './route.js'
import { createAck } from './ack.js'
import { CtxWeakMap } from '../../rawctx.js'

type Ack = ReturnType<typeof createAck>

export const HANDOFF_TOOL = 'voice_task'
export const END_TOOL = 'voice_end'
const MAX_LINES = 24
const keyOf = (id: string) => `voice.thread.${id}`
// ponytail: calendar reads only. Add a name when another quick lookup is still taking the main-chat path.
const LOOKUP_TOOLS = new Set(['calendar_events', 'calendar_freebusy'])
const REAL_WORK = /\b(send|create|book|delete|move|reschedule|invite|draft|write|email|e-mail|add|cancel|remind|run|execute|launch|install|terminal|command|commands|cli|shell|script|build|deploy|git|npm|pnpm|cursor|codex)\b/i
/** A spoken request to run something on a computer. */
const COMMAND = /\b(run|execute|launch|install|terminal|command|commands|cli|shell|script|git|npm|pnpm|cursor-agent|codex)\b/i
const LOOKUP_Q = /\b(what'?s on|what is on|calendar|schedule|free\s?busy|am i free)\b/i

export interface VoiceLine { role: 'user' | 'assistant'; text: string }

/** ponytail: in-memory. Lost on restart; the task itself is already in the chat. */
const pending = new Map<string, string>()
/** ponytail: in-memory set of open calls. Lost on restart; the client marks the call again. */
const live = new Set<string>()

const TOOL = {
  name: HANDOFF_TOOL,
  description: 'Hand real work to the main chat: sending, writing, changing something, or more than a short spoken answer. A quick lookup such as the calendar is not this. Pass the task in the owner\'s words. Do not do that work yourself.',
  input_schema: { type: 'object', properties: { task: { type: 'string', description: 'What the main chat should do' } }, required: ['task'] },
} as ToolParam

const SETTINGS_TOOL: ToolDef = {
  name: 'read_app_settings',
  description: 'Read the app settings (model, theme, timezone, approval modes, budgets and so on). Read only; secrets are hidden. To change a setting, call voice_task.',
  properties: {},
  required: [],
  summary: () => 'Read app settings',
  async run(_i, c) { return JSON.stringify(redactSecrets(c.ctx.settings.get())) },
}
const SECRET_KEY = /key|token|secret|password|credential/i
function redactSecrets(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redactSecrets)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? '[hidden]' : redactSecrets(x)]))
  return v
}

const END = {
  name: END_TOOL,
  description: 'Hang up the voice call. Use when the owner says goodbye, says that is all, or the conversation is clearly over. Say a brief goodbye in the same reply, then call this.',
  input_schema: { type: 'object', properties: {}, required: [] },
} as ToolParam

const PREFACE = 'Voice thread: you are speaking out loud with the owner. Talk like a person: concise and natural, but answer fully, with every fact, number and step they asked for, and never drop key information to be brief. Plain spoken words only: no markdown, lists, headings, or symbols. Be proactive: suggest the obvious next step, offer a relevant follow-up, ask one brief clarifying question when it would help, and keep the conversation moving. You can read the app settings with read_app_settings; changing a setting is real work, so hand it to voice_task. Running a command, a CLI, a script or anything in a terminal is real work too: call voice_task with only what the owner asked, in their words. Never add where or how to run it (which computer, box or Mac, interactive or not, safe or not, which tool); the main chat decides that. Never say you cannot run commands, never refuse, and never ask the owner to run it themselves. Never use filler or acknowledgement phrases ("one sec", "let me check", "hold on", "okay, on it", "sure"); just answer, or call the tool silently and then answer. A quick lookup such as the calendar is answered here: call the calendar tool and do not call voice_task. For real work, call voice_task with the task in the owner\'s words and do not do that work in this thread. When the owner says goodbye, says that is all, or the conversation is clearly over, say a brief goodbye and call voice_end.'

export function isQuickLookup(text: string): boolean {
  return LOOKUP_Q.test(text) && !REAL_WORK.test(text)
}

/** Real work the main chat should do. The voice acknowledges before any model call. */
export function isDelegation(text: string): boolean {
  return REAL_WORK.test(text) && !isQuickLookup(text)
}

export function voiceHistory(ctx: Ctx, agentId: string): VoiceLine[] {
  try {
    const raw = kvGet(ctx.db, keyOf(agentId))
    const v = raw ? JSON.parse(raw) as VoiceLine[] : []
    return Array.isArray(v) ? v.filter((l) => l && (l.role === 'user' || l.role === 'assistant') && typeof l.text === 'string' && l.text.trim()) : []
  } catch { return [] }
}

export function saveVoiceHistory(ctx: Ctx, agentId: string, lines: VoiceLine[]): void {
  kvSet(ctx.db, keyOf(agentId), JSON.stringify(lines.slice(-MAX_LINES)))
}

export function clearVoiceThread(ctx: Ctx, agentId: string): void {
  clearPreface(ctx, agentId)
  kvSet(ctx.db, keyOf(agentId), '')
  live.delete(agentId)
  for (const [mid, id] of pending) if (id === agentId) pending.delete(mid)
}

export function setVoiceLive(agentId: string, on: boolean): void {
  if (on) live.add(agentId)
  else live.delete(agentId)
}

export function voiceCallLive(agentId: string): boolean {
  return live.has(agentId)
}

/** One line for reading a finished task back: the first sentence, at most 30 words, markdown and code dropped. */
export function summaryOf(text: string): string {
  const t = text.replace(/```[\s\S]*?```/g, ' ').replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim()
  if (!t) return 'Done.'
  const sentence = t.split(/(?<=[.!?])\s/)[0] ?? t
  const words = sentence.split(' ')
  return (words.length > 30 ? `${words.slice(0, 30).join(' ')}.` : sentence).slice(0, 240)
}

/** One short line on the voice thread. The main chat is not touched. */
export function pushVoiceSummary(ctx: Ctx, agentId: string, text: string): string {
  const summary = summaryOf(text)
  const hist = voiceHistory(ctx, agentId)
  hist.push({ role: 'assistant', text: summary })
  saveVoiceHistory(ctx, agentId, hist)
  return summary
}

/** A pending approval during a call is said out loud, so a voice-run command does not wait unseen. The approval itself is unchanged. */
export function noteVoiceApproval(ctx: Ctx, agentId: string, title?: string): void {
  if (!live.has(agentId)) return
  const text = `I need your approval on screen${title ? ` for ${title.replace(/[.!?]+$/, '')}` : ''}.`
  ctx.hub.publish('voice', { type: 'summary', agentId, text: pushVoiceSummary(ctx, agentId, text) })
}

export function noteVoiceSummary(ctx: Ctx, messageId: string, text: string): { agentId: string; summary: string } | null {
  const agentId = pending.get(messageId)
  if (!agentId) return null
  pending.delete(messageId)
  return { agentId, summary: pushVoiceSummary(ctx, agentId, text) }
}

const empty = { said: '', handoff: false, end: false }

function lookupDefs(ctx: Ctx, agent: Agent): ToolDef[] {
  const out: ToolDef[] = []
  for (const m of ctx.plugins.activeFor(agent)) {
    for (const d of m.tools) {
      if (!LOOKUP_TOOLS.has(d.name) || d.write || d.review) continue
      if (ctx.plugins.policy(m.id, d.name) === 'block') continue
      out.push(d)
    }
  }
  return out
}

function pickLookup(text: string, defs: ToolDef[]): ToolDef | undefined {
  const want = /\b(free|busy)\b/i.test(text) ? 'calendar_freebusy' : 'calendar_events'
  return defs.find((d) => d.name === want) ?? defs.find((d) => d.name === 'calendar_events') ?? defs[0]
}

function dayRange(tz: string): { from: string; to: string } {
  const from = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const [y, m, d] = from.split('-').map(Number)
  const to = new Date(Date.UTC(y!, (m ?? 1) - 1, (d ?? 1) + 1)).toISOString().slice(0, 10)
  return { from, to }
}

function paramOf(def: ToolDef): ToolParam {
  return { name: def.name, description: def.description, input_schema: def.inputSchema ?? { type: 'object', properties: def.properties, required: def.required } } as ToolParam
}

async function quietRun(ctx: Ctx, agent: Agent, def: ToolDef, input: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
  const turn: TurnState = { quiet: true, tainted: false, sources: new Set(), source: 'user' }
  const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  return def.run(input, {
    ctx, t, signal: signal ?? new AbortController().signal, toolUseId: uid(), toolEntryId: '',
    authorizedBy: 'owner', tail() {}, source: 'user', isChild: false, turn, widget: () => '', attach() {},
  })
}

/** Spoken replies are short and latency-bound: reasoning effort is fixed low. ponytail: no setting; add one if a Bot needs deeper voice answers. */
export const VOICE_EFFORT = 'low' as const
const PREFACE_TTL_MS = 30_000
// ponytail: per-agent, in-memory, 30 s. A snapshot change inside the window (new memory, settings) shows up on the turn after it.
const prefaceCaches = new CtxWeakMap<Map<string, { at: number; p: ReturnType<typeof buildPreface> }>>()
const prefaceCache = (ctx: Ctx) => { let m = prefaceCaches.get(ctx); if (!m) prefaceCaches.set(ctx, (m = new Map())); return m }
async function buildPreface(ctx: Ctx, agent: Agent) {
  const snap = buildSnapshot(ctx, agent)
  return [...await buildSystem(ctx, agent, snap), { type: 'text' as const, text: PREFACE }]
}
function preface(ctx: Ctx, agent: Agent, now = Date.now()) {
  const hit = prefaceCache(ctx).get(agent.id)
  if (hit && now - hit.at < PREFACE_TTL_MS) return hit.p
  const p = buildPreface(ctx, agent)
  prefaceCache(ctx).set(agent.id, { at: now, p })
  p.catch(() => prefaceCache(ctx).delete(agent.id))
  return p
}
export const clearPreface = (ctx: Ctx, agentId: string): void => void prefaceCache(ctx).delete(agentId)

function voiceTools(ctx: Ctx, agent: Agent) {
  const defs = [...lookupDefs(ctx, agent), SETTINGS_TOOL]
  return { defs, tools: [TOOL, END, ...defs.map(paramOf)] }
}

/** Call start: build the preface and warm the provider prompt cache for the models this Bot's spoken turns can route to. Never throws, never blocks. */
export async function prewarmVoice(ctx: Ctx, agent: Agent): Promise<void> {
  try {
    const system = await preface(ctx, agent)
    const botModel = ctx.settings.modelFor(agent)
    const models = [...new Set([botModel, ctx.settings.lowModel(agent)].filter((m) => providerOf(m) === providerOf(botModel)))]
    const { tools } = voiceTools(ctx, agent)
    if (!ctx.claude.prewarm) return
    await Promise.all(models.map((model) => ctx.claude.prewarm!({ model, system, messages: [{ role: 'user', content: '.' }], tools, effort: VOICE_EFFORT, agentId: agent.id, source: 'prewarm' }).catch(() => {})))
  } catch { /* a missed warm-up costs only the first turn */ }
}

type TurnOut = { said: string; handoff: boolean; end: boolean; task?: string; model?: string }
/** Server-side stages of one spoken turn, ms: preface build, request start to first model text, whole turn. */
export interface VoiceMs { preface: number; ttft?: number; total: number }

/** One spoken turn. History stays on the voice thread. A handoff is one line in the main chat, then the main agent runs the task. */
export async function runVoiceTurn(ctx: Ctx, agent: Agent, text: string, onDelta: (d: string) => void, signal?: AbortSignal, barge?: boolean, mode: VoiceModelMode = 'auto'): Promise<{ said: string; handoff: boolean; end: boolean; ms?: VoiceMs; model?: string }> {
  const t0 = Date.now()
  // First, so the timer also covers the preface and history work. The ack is spoken but never kept in `said` or the history.
  const ack = createAck({ agentId: agent.id, ms: Number(ctx.settings.pluginSetting('voice', 'voiceAckMs') ?? 1200), timed: isDelegation(text) ? 'work' : isQuickLookup(text) ? 'lookup' : false, say: onDelta, signal, barge })
  try {
  const hist = voiceHistory(ctx, agent.id)
  hist.push({ role: 'user', text })
  if (signal?.aborted) return empty
  const botModel = ctx.settings.modelFor(agent)
  const known = cachedModels(ctx, providerOf(botModel))
  const system = await preface(ctx, agent)
  const t1 = Date.now()
  let ttft: number | undefined
  const timed = (d: string) => { ttft ??= Date.now() - t1; onDelta(d) }
  const r = isQuickLookup(text)
    ? await answerLookup(ctx, agent, hist, text, system, botModel, known, timed, ack, signal, mode)
    : await converse(ctx, agent, hist, text, system, botModel, known, timed, ack, signal, mode)
  if (signal?.aborted) return empty
  const said = takeSpoken(r.said).trim()
  if (said) hist.push({ role: 'assistant', text: said }) // an empty line would be a blank turn for the model
  saveVoiceHistory(ctx, agent.id, hist)
  if (r.handoff) {
    ack.tool('work') // no-op if the model already spoke or acked; covers a silent or forced handoff
    // A command request goes over in the owner's own words: the voice model has written its own where-and-how into the task before.
    const task = (COMMAND.test(text) ? text : r.task || text).trim().slice(0, 2000) || text
    ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'event_line', text: `Task from voice: ${oneLine(task)}` })
    const messageId = uid()
    pending.set(messageId, agent.id)
    await ctx.loop.sendPrompt({ agentId: agent.id, messageId, text: handoffPrompt(task, text), hidden: true, initiator: 'user' })
  }
  const ms = { preface: t1 - t0, ...(ttft === undefined ? {} : { ttft }), total: Date.now() - t0 }
  log.info('voice', 'turn', { ms, model: r.model, effort: VOICE_EFFORT })
  return { said, handoff: r.handoff, end: r.end, ms, model: r.model }
  } finally { ack.done() }
}

/** One short line for the main chat: the first sentence, at most 12 words, no trailing period. */
export function oneLine(task: string): string {
  const first = task.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0] ?? ''
  const words = first.split(' ')
  return (words.length > 12 ? `${words.slice(0, 12).join(' ')}…` : first).replace(/[.!]+$/, '')
}

/** What the main chat gets for a voice task. A command request says which computer and how to report back. */
export function handoffPrompt(task: string, heard = task): string {
  if (!COMMAND.test(task) && !COMMAND.test(heard)) return task
  return `${task}\n\n(Asked by voice. This note overrides any where-or-how wording in the task above. "The terminal", "my computer" or "my Mac" means the owner's Mac: run commands there with the host shell tools, under the normal approval rules, not on your box unless the owner said the box. Start CLI agents through their own tools so they open live in the terminal view on the Mac: claude with Claude Code. Run it now rather than explaining limits, then reply with the result in one plain sentence, since it is read aloud.)`
}

/** Calendar-style lookup: the tool, then a streamed answer. Not a main-chat task. */
async function answerLookup(ctx: Ctx, agent: Agent, hist: VoiceLine[], text: string, system: Awaited<ReturnType<typeof preface>>, botModel: string, known: string[] | undefined, onDelta: (d: string) => void, ack: Ack, signal?: AbortSignal, mode: VoiceModelMode = 'auto'): Promise<TurnOut> {
  let said = ''
  const def = pickLookup(text, lookupDefs(ctx, agent))
  if (def) ack.tool('lookup')
  let data = 'No calendar is connected.'
  if (def && !signal?.aborted) {
    try { data = (await quietRun(ctx, agent, def, dayRange(ctx.settings.timezone()), signal)).slice(0, 2000) }
    catch (e) { data = e instanceof Error ? e.message : 'The calendar could not be read.' }
  }
  if (signal?.aborted) return empty
  const routed = routeVoiceModel({ mode, text, botModel, low: ctx.settings.lowModel(agent), known, lookup: true })
  const messages: Msg[] = hist.map((l, i) => ({ role: l.role, content: i === hist.length - 1 ? `${text}\n\nCalendar data, already fetched:\n${data}\nSay only the answer, concise but with every fact asked for.` : l.text }))
  let end = false
  const msg = await ctx.claude.stream({
    model: routed.model, system, messages, tools: [END], effort: VOICE_EFFORT, agentId: agent.id, source: 'voice', signal,
  }, {
    start() {},
    delta(kind, d) { if (kind === 'text' && !signal?.aborted) { ack.text(); said += d; onDelta(d) } },
    tool: (n) => { if (n !== END_TOOL) ack.tool('lookup') },
  })
  if (signal?.aborted) return empty
  if (msg.content.some((b) => b.type === 'tool_use' && b.name === END_TOOL)) end = true
  if (end && !said.trim()) { const bye = 'Bye.'; said += bye; onDelta(bye) }
  return { said, handoff: false, end, model: routed.model }
}

async function converse(ctx: Ctx, agent: Agent, hist: VoiceLine[], text: string, system: Awaited<ReturnType<typeof preface>>, botModel: string, known: string[] | undefined, onDelta: (d: string) => void, ack: Ack, signal?: AbortSignal, mode: VoiceModelMode = 'auto'): Promise<TurnOut> {
  const { defs, tools } = voiceTools(ctx, agent)
  const work = isDelegation(text)
  const routed = routeVoiceModel({ mode, text, botModel, low: ctx.settings.lowModel(agent), known, handoff: work })
  const messages: Msg[] = hist.map((l) => ({ role: l.role, content: l.text }))
  let said = ''
  let end = false
  let handoff = false
  let task = ''
  for (let round = 0; round < 3; round++) {
    const msg = await ctx.claude.stream({
      model: routed.model, system, messages, tools, effort: VOICE_EFFORT, agentId: agent.id, source: 'voice', signal,
    }, {
      start() {},
      delta(kind, d) {
        if (kind !== 'text' || signal?.aborted) return
        ack.text(); said += d; onDelta(d)
      },
      tool: (n) => { if (n !== END_TOOL) ack.tool(n === HANDOFF_TOOL ? 'work' : 'lookup') },
    })
    if (signal?.aborted) return empty
    const uses = msg.content.filter((b) => b.type === 'tool_use')
    if (!uses.length) break
    if (uses.some((b) => b.type === 'tool_use' && b.name === END_TOOL)) end = true
    // Providers that never call the early `tool` hook still ack here.
    for (const u of uses) if (u.type === 'tool_use' && u.name !== END_TOOL) ack.tool(u.name === HANDOFF_TOOL ? 'work' : 'lookup')
    const hand = uses.find((b) => b.type === 'tool_use' && b.name === HANDOFF_TOOL)
    if (hand && hand.type === 'tool_use') {
      const raw = (hand.input as { task?: unknown } | null)?.task
      task = (typeof raw === 'string' ? raw : text).trim().slice(0, 2000) || text
      handoff = true
      break
    }
    if (end) {
      if (!said.trim()) { said = 'Bye.'; onDelta(said) }
      break
    }
    const reads = uses.filter((b) => b.type === 'tool_use' && defs.some((d) => d.name === b.name))
    if (!reads.length) break
    const results: { type: 'tool_result'; tool_use_id: string; content: string }[] = []
    for (const u of reads) {
      if (u.type !== 'tool_use') continue
      const def = defs.find((d) => d.name === u.name)!
      const input = (u.input && typeof u.input === 'object' ? u.input : {}) as Record<string, unknown>
      let out = 'The lookup failed.'
      try { out = (await quietRun(ctx, agent, def, input, signal)).slice(0, 2000) } catch (e) { out = e instanceof Error ? e.message : out }
      results.push({ type: 'tool_result', tool_use_id: u.id, content: out })
    }
    if (signal?.aborted) return empty
    messages.push({ role: 'assistant', content: msg.content })
    messages.push({ role: 'user', content: results })
  }
  if (work && !end && !handoff) { handoff = true; task = text }
  return { said, handoff: handoff && !end, end, task, model: routed.model }
}
