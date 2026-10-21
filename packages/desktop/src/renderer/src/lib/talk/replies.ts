import type { Entry } from '@grokbot/protocol'
import type { TalkEvent } from './machine'

export interface ReplyFeed {
  /** New assistant text since the last feed of this entry (whole entries are diffed: the stream carries the growing text). */
  delta: string
  /** The assistant entry finished streaming: flush the chunker. */
  final: boolean
  events: TalkEvent[]
}

/**
 * Turns the Bot's entry stream into speech deltas and machine events for one call.
 * Entries older than `since` (replays after a reconnect), proactive/held output and sub-agent output are ignored.
 * ponytail: `since` compares the server's createdAt to the local clock, so a remote server with a skewed clock may drop or replay entries.
 */
export function createReplyAdapter(agentId: string, since: number) {
  const spoken = new Map<string, number>()
  const tools = new Set<string>()
  return {
    feed(e: Entry): ReplyFeed {
      const out: ReplyFeed = { delta: '', final: false, events: [] }
      if (e.agentId !== agentId || e.createdAt < since || e.authorAgentId) return out
      const b = e.body
      if (b.kind === 'assistant_text') {
        if (b.proactive || b.held) return out
        const prev = spoken.get(e.entryId) ?? 0
        const from = b.text.length < prev ? 0 : prev
        out.delta = b.text.slice(from)
        out.final = !b.streaming
        spoken.set(e.entryId, b.text.length)
        if (out.delta) out.events.push({ type: 'botText' })
      } else if (b.kind === 'tool_call' && b.status === 'running' && !tools.has(b.toolUseId)) {
        tools.add(b.toolUseId)
        out.events.push({ type: 'toolStart', name: b.name, input: b.input })
      } else if (b.kind === 'approval' && b.status === 'pending') {
        out.events.push({ type: 'approvalPending', id: b.approvalId })
      }
      return out
    },
  }
}
