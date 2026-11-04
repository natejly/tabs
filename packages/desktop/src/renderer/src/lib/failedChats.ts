import { OUTCOME_NOISE, type Entry } from '@boathouse/protocol'

export type FailedChat = { sessionId: string; seq: number }

/** agent id -> the chat whose newest outcome entry is an error. A newer error sets it; a newer non-noise entry clears it. Older or equal seq (Transcript.update re-publishes old entries), noise and unrelated Bots are no-ops that return the same object (no re-render). */
export function failedAfter(m: Record<string, FailedChat>, e: Pick<Entry, 'agentId' | 'sessionId' | 'seq'> & { body: { kind: string } }): Record<string, FailedChat> {
  const cur = m[e.agentId]
  if (cur && e.seq <= cur.seq) return m
  if (e.body.kind === 'error') return { ...m, [e.agentId]: { sessionId: e.sessionId, seq: e.seq } }
  if (OUTCOME_NOISE.has(e.body.kind) || !cur) return m
  const { [e.agentId]: _g, ...rest } = m
  return rest
}
