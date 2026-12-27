export interface TypingEntry { entryId?: string; agentId: string; authorAgentId?: string; sessionId?: string; body: { kind: string; streaming?: boolean; text?: string; from?: unknown; /** A steer acknowledgement: posted beside the running turn, so it says nothing about the turn's own text. */ ack?: boolean } }

/** Last-write-wins per bot: 'streaming' = tokens flowing, 'empty' = stream open but no text, 'done' = reply finished.
 *  Undefined (key absent) means no assistant_text entry exists in this session yet. */
type TextState = 'streaming' | 'empty' | 'done'

function textStateMap(entries: TypingEntry[], sessionId?: string): Map<string, TextState> {
  const state = new Map<string, TextState>()
  for (const e of entries) {
    if (sessionId && e.sessionId && e.sessionId !== sessionId) continue
    // The owner's new message starts a new turn: earlier finished replies don't count.
    if (e.body.kind === 'user_message' && !e.body.from) { state.clear(); continue }
    const id = e.authorAgentId ?? e.agentId
    // Work after a finished reply ("I'll build X…" then minutes of tools) brings the status row back until the next text streams.
    if (e.body.kind === 'tool_call' || e.body.kind === 'thinking') { if (state.get(id) === 'done') state.delete(id); continue }
    if (e.body.kind !== 'assistant_text' || e.body.ack) continue
    if (e.body.streaming) {
      state.set(id, e.body.text ? 'streaming' : 'empty')
    } else {
      state.set(id, 'done')
    }
  }
  return state
}

/** Active bots currently outputting tokens — show typing dots. Clears on stream end, turn completion, or stop. */
export function typingBots(active: string[], entries: TypingEntry[], sessionId?: string): string[] {
  const m = textStateMap(entries, sessionId)
  return [...new Set(active)].filter((id) => m.get(id) === 'streaming')
}

/** Active bots not yet outputting tokens (thinking, tool calls, waits) — show shimmer status.
 *  Clears once the reply is complete ('done') so no stale shimmer after turn end, error, or abort. */
export function statusBots(active: string[], entries: TypingEntry[], sessionId?: string): string[] {
  const m = textStateMap(entries, sessionId)
  return [...new Set(active)].filter((id) => { const s = m.get(id); return s === undefined || s === 'empty' })
}

/** The shimmer status line pauses while an approval card waits: the card is the thing to look at. */
export const statusPaused = (entries: TypingEntry[]): boolean => entries.some((e) => e.body.kind === 'approval' && (e.body as { status?: string }).status === 'pending')

/** The reply dots follow text tokens only. A Bot "types" while its assistant text keeps growing; thinking, tool calls and waits are not typing. */
export const TEXT_GAP_MS = 600 // no text delta for this long: the Bot is doing something else, so the status character comes back

/** Per Bot, the open text block of this turn: its entry id and length. A tool call or thinking entry after it, or a finished reply, means that text is over (the entry itself stays flagged streaming until the whole model message ends, which can be after a tool_use began). */
export function openText(entries: TypingEntry[], sessionId?: string): Map<string, { key: string; len: number }> {
  const open = new Map<string, { key: string; len: number }>()
  for (const e of entries) {
    if (sessionId && e.sessionId && e.sessionId !== sessionId) continue
    if (e.body.kind === 'user_message' && !e.body.from) { open.clear(); continue }
    const id = e.authorAgentId ?? e.agentId
    if (e.body.kind === 'tool_call' || e.body.kind === 'thinking') { open.delete(id); continue }
    if (e.body.kind !== 'assistant_text' || e.body.ack) continue
    const text = e.body.text ?? ''
    if (e.body.streaming && text.trim()) open.set(id, { key: e.entryId ?? id, len: text.length })
    else open.delete(id)
  }
  return open
}

/** What the state machine remembers per Bot: when its text last grew, and whether a tool_use started since (then growth of the same block no longer counts: only a new text block starts typing again). */
export interface TextFlow { key: string; len: number; at: number; ended?: boolean }

/** One step: a first delta (or a new text block) starts typing now; growth refreshes it; a Bot with no open text is forgotten. `toolStarted` Bots end their current block at once. Pure: the caller supplies `now`. */
export function flowStep(prev: Map<string, TextFlow>, open: Map<string, { key: string; len: number }>, now: number, toolStarted: string[] = []): Map<string, TextFlow> {
  const next = new Map<string, TextFlow>()
  for (const [id, o] of open) {
    const p = prev.get(id)
    let f: TextFlow = !p || p.key !== o.key ? { key: o.key, len: o.len, at: now } : p.len !== o.len && !p.ended ? { ...p, len: o.len, at: now } : p
    if (toolStarted.includes(id)) f = { ...f, ended: true }
    next.set(id, f)
  }
  return next
}

/** Bots whose dots show now: text arrived within the gap and no tool started since. */
export const flowTyping = (flow: Map<string, TextFlow>, now: number): string[] => [...flow].filter(([, f]) => !f.ended && now - f.at < TEXT_GAP_MS).map(([id]) => id)

/** Ms until the next Bot's dots lapse (to schedule a re-render), or undefined when none are showing. */
export function flowExpiry(flow: Map<string, TextFlow>, now: number): number | undefined {
  const left = [...flow.values()].filter((f) => !f.ended && now - f.at < TEXT_GAP_MS).map((f) => TEXT_GAP_MS - (now - f.at))
  return left.length ? Math.min(...left) : undefined
}
