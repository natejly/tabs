import { SSE_CHANNELS, type SseChannel, type SseChannelMap } from '@boathouse/protocol'

export type SseMessage = { [C in SseChannel]: { channel: C; data: SseChannelMap[C] } }[SseChannel]

/** Build the /events URL. EventSource cannot set headers, so the URL carries a single-use ticket from POST /api/events/ticket, never the token. */
export function buildEventsUrl(conn: { url: string }, ticket: string, opts: { agentId?: string; since?: number; activity?: boolean } = {}): string {
  const q = new URLSearchParams({ ticket })
  if (opts.agentId) q.set('agentId', opts.agentId)
  if (opts.since) q.set('since', String(opts.since))
  if (opts.activity) q.set('activity', '1')
  return `${conn.url}/events?${q}`
}

/** Parse one SSE frame's channel + data; null for unknown channels or malformed JSON. */
export function decodeFrame(channel: string, data: string): SseMessage | null {
  if (!(SSE_CHANNELS as string[]).includes(channel)) return null
  try {
    const parsed = JSON.parse(data)
    if (parsed === null || typeof parsed !== 'object') return null
    return { channel, data: parsed } as SseMessage
  } catch {
    return null
  }
}

/** Reconnect delay: 1 s doubling to a 3 s cap. The cap is low on purpose: a restarting server must be found again within a few seconds (a ticket POST every 3 s to a dead server costs nothing), and with jitter the worst wait is 3.6 s. */
export const backoffMs = (attempt: number): number => Math.min(3000, 1000 * 2 ** Math.max(0, attempt))

/** ±20% jitter so every window and daemon doesn't hammer a restarting server in lockstep. */
export const jitter = (ms: number, rand: () => number = Math.random): number => Math.round(ms * (0.8 + 0.4 * rand()))
