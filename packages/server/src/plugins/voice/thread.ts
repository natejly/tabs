import { takeSpoken, type Agent } from '@boathouse/protocol'
import type { Msg, ToolParam } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { cachedModels } from '../../providers/keys.js'
import { providerOf } from '../../providers/models.js'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { uid } from '../../util.js'
import { routeVoiceModel } from '../../voiceRoute.js'

export const HANDOFF_TOOL = 'voice_task'
const MAX_LINES = 24
const keyOf = (id: string) => `voice.thread.${id}`

export interface VoiceLine { role: 'user' | 'assistant'; text: string }

/** ponytail: one in-memory map of handoffs waiting on the main chat. Lost on restart; the task itself is already in the chat. */
const pending = new Map<string, string>()

const TOOL = {
  name: HANDOFF_TOOL,
  description: 'Hand a real task to the main chat. Use this for anything that needs tools, files, search, or more than a short spoken answer. Pass the task in the owner\'s words. Do not do the work yourself.',
  input_schema: { type: 'object', properties: { task: { type: 'string', description: 'What the main chat should do' } }, required: ['task'] },
} as ToolParam

const PREFACE = 'Voice thread: you are speaking out loud with the owner. Talk like a person. One idea, in one or two short sentences, then a quick follow-up question when it fits. Plain spoken words only: no markdown, lists, headings, or symbols. For real work, give a brief acknowledgement and call voice_task. Do not do the work in this thread.'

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
  kvSet(ctx.db, keyOf(agentId), '')
  for (const [mid, id] of pending) if (id === agentId) pending.delete(mid)
}

/** First sentence, capped, for reading a finished task back. */
export function summaryOf(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) return 'Done.'
  const sentence = t.split(/(?<=[.!?])\s/)[0] ?? t
  const words = sentence.split(' ')
  return (words.length > 40 ? `${words.slice(0, 40).join(' ')}.` : sentence).slice(0, 280)
}

export function noteVoiceSummary(ctx: Ctx, messageId: string, text: string): { agentId: string; summary: string } | null {
  const agentId = pending.get(messageId)
  if (!agentId) return null
  pending.delete(messageId)
  const summary = summaryOf(text)
  const hist = voiceHistory(ctx, agentId)
  hist.push({ role: 'assistant', text: summary })
  saveVoiceHistory(ctx, agentId, hist)
  return { agentId, summary }
}

/** One spoken turn. History stays on the voice thread. A handoff is one line in the main chat, then the main agent runs the task. */
export async function runVoiceTurn(ctx: Ctx, agent: Agent, text: string, onDelta: (d: string) => void, signal?: AbortSignal): Promise<{ said: string; handoff: boolean }> {
  const hist = voiceHistory(ctx, agent.id)
  hist.push({ role: 'user', text })
  const snap = buildSnapshot(ctx, agent)
  const system = [...await buildSystem(ctx, agent, snap), { type: 'text' as const, text: PREFACE }]
  const botModel = ctx.settings.modelFor(agent)
  const routed = routeVoiceModel({ mode: 'auto', text, botModel, known: cachedModels(ctx, providerOf(botModel)) })
  const messages: Msg[] = hist.map((l) => ({ role: l.role, content: l.text }))
  let said = ''
  const msg = await ctx.claude.stream({
    model: routed.model,
    system,
    messages,
    tools: [TOOL],
    effort: ctx.settings.get().effort,
    agentId: agent.id,
    source: 'user',
    signal,
  }, {
    start() {},
    delta(kind, d) { if (kind === 'text' && !signal?.aborted) { said += d; onDelta(d) } },
  })
  if (signal?.aborted) return { said: '', handoff: false }
  const use = msg.content.find((b) => b.type === 'tool_use' && b.name === HANDOFF_TOOL)
  let handoff = false
  let task = ''
  if (use && use.type === 'tool_use') {
    const raw = (use.input as { task?: unknown } | null)?.task
    task = (typeof raw === 'string' ? raw : text).trim().slice(0, 2000) || text
    handoff = true
    if (!said.trim()) { said = 'On it.'; onDelta(said) }
  }
  said = takeSpoken(said)
  hist.push({ role: 'assistant', text: said.trim() })
  saveVoiceHistory(ctx, agent.id, hist)
  if (handoff) {
    ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'event_line', text: `Task from voice: ${task}` })
    const messageId = uid()
    pending.set(messageId, agent.id)
    await ctx.loop.sendPrompt({ agentId: agent.id, messageId, text: task, hidden: true, initiator: 'user' })
  }
  return { said: said.trim(), handoff }
}
