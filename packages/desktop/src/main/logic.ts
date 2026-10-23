// Pure helpers (no electron imports) so they can be unit-tested.
import type { Entry } from '@boathouse/protocol'

export function statusLabel(s: { halted: boolean; pending: number }): string {
  if (s.halted) return 'Stopped'
  return s.pending > 0 ? `${s.pending} waiting for approval` : 'Running'
}

export interface SseFrame { event: string; data: string }

/** Splits a text buffer into complete SSE frames; `rest` is the unfinished tail. Comment lines (":") are ignored. */
export function parseSse(buf: string): { frames: SseFrame[]; rest: string } {
  const parts = buf.replace(/\r\n?/g, '\n').split('\n\n')
  const rest = parts.pop() ?? ''
  const frames: SseFrame[] = []
  for (const p of parts) {
    let event = 'message'
    const data: string[] = []
    for (const line of p.split('\n')) {
      if (line.startsWith(':') || !line) continue
      const i = line.indexOf(':')
      const field = i < 0 ? line : line.slice(0, i)
      const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
    }
    if (data.length) frames.push({ event, data: data.join('\n') })
  }
  return { frames, rest }
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** What (if anything) to notify for an entry. `key` dedupes (entryId + status). */
export function notificationFor(entry: Entry, agentName: string): { title: string; body: string; key: string } | null {
  const b = entry.body
  if (b.kind === 'approval' && b.status === 'pending')
    return { title: `${agentName} needs approval`, body: clip(b.presentation ? [b.presentation.title, b.presentation.summary ?? b.presentation.items?.[0]?.primary].filter(Boolean).join(': ') : `${b.title}: ${b.summary}`, 120), key: `${entry.entryId}:pending` }
  if (b.kind === 'assistant_text' && b.proactive && !b.held && !b.streaming)
    return { title: agentName, body: clip(b.text, 140), key: `${entry.entryId}:text` }
  if (b.kind === 'error' && b.message.startsWith('Daily spend limit'))
    return { title: agentName, body: clip(b.message, 140), key: `${entry.entryId}:error` }
  return null
}

/** Daemon respawn delay: 2 s doubling to 60 s. */
export const daemonBackoffMs = (attempt: number): number => Math.min(60_000, 2000 * 2 ** Math.max(0, attempt))

/** SSE reconnect delay: 1 s doubling to 15 s. */
export const sseBackoffMs = (attempt: number): number => Math.min(15_000, 1000 * 2 ** Math.max(0, attempt))

/** Masks a secret anywhere in a log line (updater errors must never carry BOATHOUSE_GH_TOKEN). */
export const redactToken = (text: string, token: string): string => (token ? text.split(token).join('***') : text)
