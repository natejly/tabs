import { StringDecoder } from 'node:string_decoder'
import { Transform } from 'node:stream'
import { redact } from '@boathouse/protocol/redact'
// Pure helpers (no electron imports) so they can be unit-tested.
import type { Entry } from '@boathouse/protocol'
import { shownError } from '../renderer/src/lib/visibility'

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

const needsUser = (message: string): boolean => /fail|limit/i.test(message)

/** What (if anything) to notify for an entry. Approvals, failures, and finished background jobs. `key` dedupes. */
export function notificationFor(entry: Entry, agentName: string, dev = false): { title: string; body: string; key: string } | null {
  const n = rawNotificationFor(entry, agentName, dev) // lock screen: no secrets or home paths
  return n && { ...n, title: redact(n.title), body: redact(n.body) }
}
function rawNotificationFor(entry: Entry, agentName: string, dev: boolean): { title: string; body: string; key: string } | null {
  const b = entry.body
  if (b.kind === 'approval' && b.status === 'pending')
    return { title: `${agentName} needs approval`, body: clip(b.intent ? `${b.title}: ${b.intent}` : b.presentation ? [b.presentation.title, b.presentation.summary ?? b.presentation.items?.[0]?.primary].filter(Boolean).join(': ') : `${b.title}: ${b.summary}`, 120), key: `${entry.entryId}:pending` }
  if (b.kind === 'task_event' && b.event === 'failed')
    return { title: `${agentName}: ${b.title} failed`, body: dev ? clip(b.result ?? b.title, 140) : "Didn't finish. Open the chat for details.", key: `${entry.entryId}:failed` }
  if (b.kind === 'task_event' && b.event === 'finished' && b.taskKind === 'subagent')
    return { title: `${agentName}: ${b.title} finished`, body: clip(b.result ?? 'Finished', 140), key: `${entry.entryId}:finished` }
  if (b.kind === 'assistant_text' && b.proactive?.source === 'task' && !b.held && !b.streaming)
    return { title: agentName, body: clip(b.text, 140), key: `${entry.entryId}:text` }
  if (b.kind === 'error' && needsUser(b.message))
    return { title: agentName, body: clip(shownError(b.message, dev), 140), key: `${entry.entryId}:error` }
  return null
}

export interface DeskNote { agentId: string; agentName: string; title: string; body: string }

/** One notification per chat. Several notes for the same Bot become a single grouped one. */
export function groupNotes(notes: DeskNote[]): { agentId: string; title: string; body: string }[] {
  const groups = new Map<string, DeskNote[]>()
  for (const n of notes) groups.set(n.agentId, [...(groups.get(n.agentId) ?? []), n])
  return [...groups].map(([agentId, g]) => g.length === 1
    ? { agentId, title: g[0]!.title, body: g[0]!.body }
    : { agentId, title: `${g[0]!.agentName}: ${g.length} updates`, body: clip(g.map((x) => x.body).join('\n'), 180) })
}

/** Daemon respawn delay: 2 s doubling to 60 s. */
export const daemonBackoffMs = (attempt: number): number => Math.min(60_000, 2000 * 2 ** Math.max(0, attempt))

/** SSE reconnect delay: 1 s doubling to 15 s. */
export const sseBackoffMs = (attempt: number): number => Math.min(15_000, 1000 * 2 ** Math.max(0, attempt))

/** Masks a secret anywhere in a log line (updater errors must never carry BOATHOUSE_GH_TOKEN). */
export const redactToken = (text: string, token: string): string => (token ? text.split(token).join('***') : text)

/** True when a process with this pid exists (signal 0 only probes; EPERM still means it exists). */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

/** Does a `ps -o command=` line look like our server? Dev: `node --import tsx src/main.ts`; packaged: an Electron utility (node service) helper running server.mjs. */
export const isServerCommand = (cmd: string): boolean =>
  /(^|\s)src\/main\.ts\b/.test(cmd) || /server\.mjs|boathouse-server/.test(cmd) || (/utility-sub-type=node\.mojom\.NodeService/.test(cmd) && /Boathouse/.test(cmd))

/** Line-wise redacting Transform for child stdout/stderr -> log files. Partial lines wait for their newline; the rest flushes at end. */
export function redactLines(): Transform {
  let rest = ''
  const dec = new StringDecoder('utf8') // multi-byte chars can straddle chunks
  return new Transform({
    transform(chunk, _enc, cb) {
      const lines = (rest + dec.write(chunk)).split('\n')
      rest = lines.pop() ?? ''
      cb(null, lines.map((l) => `${redact(l)}\n`).join(''))
    },
    flush(cb) { cb(null, rest ? redact(rest) : '') },
  })
}
