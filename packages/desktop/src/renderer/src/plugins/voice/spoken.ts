import type { Entry } from '@boathouse/protocol'

/** The words a Bot's own finished voice_speak call asks to read aloud, or null: not that Bot's, not voice_speak, an author agent's, older than the mount (a replay), or already played. Marks the entry played. */
export function spokenText(e: Entry, botId: string | undefined, mountedAt: number, done: Set<string>): string | null {
  const b = e.body
  if (!botId || e.agentId !== botId) return null
  if (b.kind !== 'tool_call' || b.name !== 'voice_speak' || b.status !== 'done' || e.authorAgentId) return null
  if (e.createdAt < mountedAt || done.has(e.entryId)) return null // a replay of an older card stays silent
  done.add(e.entryId)
  const text = String((b.input as { text?: unknown } | null)?.text ?? '').trim()
  return text || null
}
