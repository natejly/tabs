import { useSyncExternalStore } from 'react'
import type { Entry } from '@boathouse/protocol'
import { replyText } from './visibility'

/** The Bot's latest reply in the open thread, for the floating card in full screen. Chat (always mounted) feeds it. */
export interface LastReply { id: string; text: string; streaming: boolean }
const replies = new Map<string, LastReply | null>()
const subs = new Set<() => void>()

/** The last assistant text, unless you spoke after it (then there is nothing new to show). A steer acknowledgement is not a reply. */
export function replyOf(entries: readonly Entry[]): LastReply | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const b = entries[i]!.body
    if (b.kind === 'user_message') return null
    // the same extraction the transcript uses: a reply that echoes the <msg id/> scaffolding (or is only NO_REPLY) shows without it
    if (b.kind === 'assistant_text' && !b.ack) { const text = replyText(b); if (text.trim()) return { id: entries[i]!.entryId, text, streaming: b.streaming } }
  }
  return null
}
export function setLastReply(agentId: string, r: LastReply | null): void {
  const cur = replies.get(agentId) ?? null
  if (cur?.id === r?.id && cur?.text === r?.text && cur?.streaming === r?.streaming) return
  replies.set(agentId, r); subs.forEach((f) => f())
}
export const useLastReply = (agentId: string | undefined): LastReply | null =>
  useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => (agentId ? replies.get(agentId) ?? null : null))
