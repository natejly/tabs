export interface TypingEntry { agentId: string; authorAgentId?: string; sessionId?: string; body: { kind: string; streaming?: boolean; text?: string; from?: unknown } }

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
    if (e.body.kind !== 'assistant_text') continue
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
