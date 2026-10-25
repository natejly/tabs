import type { Entry } from '@boathouse/protocol'
import type { TalkEvent } from './machine'

export interface ReplyFeed {
  /** New assistant text since the last feed of this entry (whole entries are diffed: the stream carries the growing text). */
  delta: string
  /** The assistant entry finished streaming: flush the chunker. */
  final: boolean
  /** The entry was wiped (a fast-model draft handed to the Bot's own model). Stop speaking it. */
  retract?: boolean
  events: TalkEvent[]
}

/**
 * Turns the Bot's entry stream into speech deltas and machine events for one call.
 * Entries at or below `floorSeq` (the Bot's newest entry when the call began, so replays after a reconnect and the previous turn stay
 * silent), proactive/held output and sub-agent output are ignored. Server sequence numbers, never wall-clock times, so clock skew is moot.
 */
export function createReplyAdapter(agentId: string, floorSeq: number) {
  const spoken = new Map<string, number>()
  const tools = new Set<string>()
  return {
    feed(e: Entry): ReplyFeed {
      const out: ReplyFeed = { delta: '', final: false, events: [] }
      if (e.agentId !== agentId || e.seq <= floorSeq || e.authorAgentId) return out
      const b = e.body
      if (b.kind === 'assistant_text') {
        if (b.proactive || b.held) return out
        const prev = spoken.get(e.entryId) ?? 0
        if (!b.text.trim() && prev > 0) {
          spoken.set(e.entryId, 0)
          return { delta: '', final: false, retract: true, events: out.events }
        }
        const from = b.text.length < prev ? 0 : prev
        out.delta = b.text.slice(from)
        out.final = !b.streaming
        spoken.set(e.entryId, b.text.length)
        if (out.delta) out.events.push({ type: 'botText' })
      } else if (b.kind === 'tool_call' && b.status === 'running' && !tools.has(b.toolUseId)) {
        tools.add(b.toolUseId)
        out.events.push({ type: 'toolStart', name: b.name, input: b.input })
      } else if (b.kind === 'approval') {
        out.events.push(b.status === 'pending' ? { type: 'approvalPending', id: b.approvalId } : { type: 'approvalResolved', id: b.approvalId })
      }
      return out
    },
  }
}
