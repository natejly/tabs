import { copyFileSync, existsSync, renameSync, rmSync, statSync, truncateSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import { Transform } from 'node:stream'
import { redact } from '@boathouse/protocol/redact'
// Pure helpers (no electron imports) so they can be unit-tested.
import { CODE_NOTE_KINDS, type CodeNote, type Entry } from '@boathouse/protocol'
import { shownError } from '../renderer/src/lib/visibility'

export function statusLabel(s: { halted: boolean; pending: number; stopFailed?: boolean }): string {
  if (s.stopFailed) return 'Stop failed'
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
export function notificationFor(entry: Entry, agentName: string, dev = false): { title: string; body: string; key: string; approvalId?: string } | null {
  const n = rawNotificationFor(entry, agentName, dev) // lock screen: no secrets or home paths
  return n && { ...n, title: redact(n.title), body: redact(n.body) }
}
function rawNotificationFor(entry: Entry, agentName: string, dev: boolean): { title: string; body: string; key: string; approvalId?: string } | null {
  const b = entry.body
  if (b.kind === 'approval' && b.status === 'pending')
    return { title: `${agentName} needs approval`, body: clip(b.intent ? `${b.title}: ${b.intent}` : b.presentation ? [b.presentation.title, b.presentation.summary ?? b.presentation.items?.[0]?.primary].filter(Boolean).join(': ') : `${b.title}: ${b.summary}`, 120), key: `${entry.entryId}:pending`, approvalId: b.approvalId }
  if (b.kind === 'task_event' && b.event === 'finished' && b.taskKind === 'subagent')
    return { title: `${agentName}: ${b.title} finished`, body: clip(b.result ?? 'Finished', 140), key: `${entry.entryId}:finished` }
  if (b.kind === 'assistant_text' && b.proactive?.source === 'task' && !b.held && !b.streaming)
    return { title: agentName, body: clip(b.text, 140), key: `${entry.entryId}:text` }
  if (b.kind === 'error' && needsUser(b.message))
    return { title: agentName, body: clip(shownError(b.message, dev), 140), key: `${entry.entryId}:error` }
  if (b.kind === 'notice' && b.text.startsWith('Google needs you to sign in again')) // written once, on the account's valid->invalid flip
    return { title: 'Google needs you to sign in again', body: clip(b.text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'), 140), key: `${entry.entryId}:google` }
  return null
}

export interface DeskNote { /** Not before this time (ms): a coding approval waits for its coding note. */ due?: number; agentId: string; /** The thread (not a side turn) the entry is in; a click opens it, no session means the Main chat. */ sessionId?: string; agentName: string; title: string; body: string; key?: string; approvalId?: string }

/** A coding session's own approval card: the coding note (it opens the session's tab and carries the same approvalId) announces it, so the card's banner must not be a second one. */
export const isCodeApproval = (entry: Entry): boolean => entry.body.kind === 'approval' && entry.body.open?.kind === 'code'
/** How long that card's banner waits for the coding note: the server holds a state 1.5 s before saying it, then the frame has to arrive. If the note never comes (Settings → Coding → Off, a rate limit) the banner shows after all: an approval is never lost. */
export const CODE_ASK_HOLD_MS = 2500

/** A Bot's own words about a coding session (its finish or failure, said after the coding note's banner) are the same event: that banner still shows but makes no sound. */
export const CODE_FOLLOWUP_QUIET_MS = 3 * 60_000
export const quietAfterCode = (lastCodeNoteAt: number | undefined, now: number): boolean => lastCodeNoteAt !== undefined && now - lastCodeNoteAt < CODE_FOLLOWUP_QUIET_MS

/** Splits queued notes into those due now and the wait until the next one (null when none is left). */
export function dueNotes<T extends { due?: number }>(items: T[], now: number): { ready: T[]; later: T[]; nextIn: number | null } {
  const ready = items.filter((i) => (i.due ?? 0) <= now), later = items.filter((i) => (i.due ?? 0) > now)
  return { ready, later, nextIn: later.length ? Math.max(0, Math.min(...later.map((i) => i.due!)) - now) : null }
}

/** Notification keys an entry update makes stale: an approval someone already answered (here, on the phone, expiry). */
export function handledKeys(entry: Entry): string[] {
  const b = entry.body
  return b.kind === 'approval' && b.status !== 'pending' ? [`${entry.entryId}:pending`] : []
}

/** Remembered keys survive restarts so an SSE replay never re-notifies. Bounded: oldest drop first. */
export const SEEN_MAX = 500
export function parseSeen(raw: string | undefined): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string').slice(-SEEN_MAX) : []
  } catch { return [] }
}
export function remember(seen: Set<string>, key: string): void {
  seen.delete(key)
  seen.add(key)
  while (seen.size > SEEN_MAX) seen.delete(seen.values().next().value as string)
}

/** Removes `dead` keys from live groups; returns the groups left with nothing to show (their notification should close). */
export function dropKeys<T extends { keys: Set<string> }>(groups: T[], dead: string[]): T[] {
  const gone: T[] = []
  for (const g of groups) {
    if (!dead.some((k) => g.keys.delete(k))) continue
    if (!g.keys.size) gone.push(g)
  }
  return gone
}

const keysOf = (g: DeskNote[]): string[] => g.flatMap((x) => (x.key ? [x.key] : []))

/** One notification per chat; several notes for the same Bot become a grouped one. Approvals are never grouped: each must be seen. `keys` are what the notification covers, so a handled item can close it. */
export function groupNotes(notes: DeskNote[]): { agentId: string; sessionId?: string; title: string; body: string; keys: string[]; approvalId?: string }[] {
  const groups = new Map<string, DeskNote[]>()
  for (const n of notes) if (!n.approvalId) groups.set(n.agentId, [...(groups.get(n.agentId) ?? []), n])
  return [
    ...notes.filter((n) => n.approvalId).map((n) => ({ agentId: n.agentId, ...(n.sessionId ? { sessionId: n.sessionId } : {}), title: n.title, body: n.body, keys: keysOf([n]), approvalId: n.approvalId })),
    ...[...groups].map(([agentId, g]) => g.length === 1
      ? { agentId, ...(g[0]!.sessionId ? { sessionId: g[0]!.sessionId } : {}), title: g[0]!.title, body: g[0]!.body, keys: keysOf(g) }
      : { agentId, ...(g.every((x) => x.sessionId === g[0]!.sessionId) && g[0]!.sessionId ? { sessionId: g[0]!.sessionId } : {}), title: `${g[0]!.agentName}: ${g.length} updates`, body: clip(g.map((x) => x.body).join('\n'), 180), keys: keysOf(g) }),
  ]
}

/** A `codenote` frame, checked (it is shown on the lock screen): ids and kind must be the known shapes, the text one short line. Anything else is dropped. */
export function validCodeNote(v: unknown): CodeNote | null {
  const n = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  if (typeof n.sessionId !== 'string' || !n.sessionId || typeof n.agentId !== 'string' || !n.agentId || typeof n.text !== 'string' || !(CODE_NOTE_KINDS as readonly unknown[]).includes(n.kind)) return null
  return { sessionId: n.sessionId, agentId: n.agentId, kind: n.kind as CodeNote['kind'], ...(typeof n.ask === 'string' ? { ask: n.ask as CodeNote['ask'] } : {}), ...(typeof n.approvalId === 'string' && n.approvalId.length <= 200 ? { approvalId: n.approvalId } : {}), ...(n.how === 'banner' || n.how === 'sound' || n.how === 'both' ? { how: n.how } : {}), ...(n.toast === true ? { toast: true } : {}), title: typeof n.title === 'string' ? n.title : '', text: clip(redact(n.text.replace(/\s+/g, ' ').trim()), 140) }
}
/** A coding note becomes a system banner only when the owner is away and Settings › Notifications (`budget.ntfy`) has not switched banners off. */
export const codeBanner = (enabled: boolean | undefined, how: 'native' | 'none'): boolean => enabled !== false && how === 'native'
/** Clicking a coding note opens that session's tab (the renderer's `code:<bot>/<session>` target). */
export const codeNoteTarget = (n: { agentId: string; sessionId: string }): string => `code:${n.agentId}/${n.sessionId}`

/** Where clicking a notification goes: the chat that holds the card. */
export const clickTarget = (n: { agentId: string }): string => `chat:${n.agentId}`

/** Approvals notify unless the owner is already looking at that exact chat; everything else only while unfocused. */
export function shouldNotify(o: { enabled?: boolean; approval: boolean; focused: boolean; visible: boolean; visibleChat: string | null; agentId: string }): boolean {
  if (o.enabled === false) return false
  if (!o.approval) return !o.focused
  return !o.focused || !o.visible || o.visibleChat !== o.agentId
}

/** Dock badge text: pending approval count, else the unread coding sessions; empty when none or stopped. */
export const badgeLabel = (pending: number, halted: boolean, unread = 0): string => (halted ? '' : pending > 0 ? String(pending) : unread > 0 ? String(unread) : '')

/** Ids out of a `GET /api/approvals` body; null when the shape is wrong (keep the old set). */
export function parseApprovals(body: unknown): string[] | null {
  return Array.isArray(body) ? body.map((a) => (a as { approvalId?: unknown })?.approvalId).filter((x): x is string => typeof x === 'string') : null
}

/** Daemon respawn delay: 2 s doubling to 60 s. */
export const daemonBackoffMs = (attempt: number): number => Math.min(60_000, 2000 * 2 ** Math.max(0, attempt))

/** For writes fired from timers: a throw there reaches uncaughtException and its crash dialog. Warns once per outage. */
export function bestEffort(write: () => void, warn: (e: unknown) => void): () => void { let failing = false; return () => { try { write(); failing = false } catch (e) { if (!failing) warn(e); failing = true } } }

/** SSE reconnect delay: 1 s doubling to 15 s. */
/** Delay before reconnecting the main-process /events stream: same 3 s cap as the renderer's (see renderer lib/sse.ts). */
export const eventsBackoffMs = (attempt: number): number => Math.min(3000, 1000 * 2 ** Math.max(0, attempt))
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
  /(^|\s)src\/main\.ts\b/.test(cmd) || /server\.mjs|boathouse-server/.test(cmd) || (/utility-sub-type=node\.mojom\.NodeService/.test(cmd) && /Tabs|Boathouse/.test(cmd))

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

/** Rotate `file` -> `.1` -> `.2` once over `max` bytes (same scheme and cap as the server's log.ts, which skips its own append under the desktop). Best effort. */
export function rotateLog(file: string, max = 5 * 1024 * 1024): void {
  try {
    if (!existsSync(file) || statSync(file).size <= max) return
    rmSync(`${file}.2`, { force: true })
    if (existsSync(`${file}.1`)) renameSync(`${file}.1`, `${file}.2`)
    renameSync(file, `${file}.1`)
  } catch { /* rotation must not block startup */ }
}

/** Rotate a log a running child still holds open (O_APPEND): copy to `.1` then truncate in place, so the child's next write lands at the start of the same file. Best effort. */
export function rotateLogInPlace(file: string, max = 5 * 1024 * 1024): void {
  try {
    if (!existsSync(file) || statSync(file).size <= max) return
    rmSync(`${file}.2`, { force: true })
    if (existsSync(`${file}.1`)) renameSync(`${file}.1`, `${file}.2`)
    copyFileSync(file, `${file}.1`)
    truncateSync(file, 0)
  } catch { /* rotation must not break the child */ }
}

/** Whether to adopt the server already answering on our port: it must serve the data root we expect. An old server (no id) is adopted with a warning. */
export function attachDecision(expected: string, served: string | undefined): 'attach' | 'refuse' | 'attach-unverified' {
  if (served === undefined) return 'attach-unverified'
  return served === expected ? 'attach' : 'refuse'
}

// ---- NM-024: banners carry actions and stack per Bot ----

/** Banner options beyond title and body: an approval gets Approve and Deny buttons; every banner stacks under its Bot (macOS groupId). */
export function bannerExtras(opts: { approval: boolean; agentId?: string }, labels: { approve: string; deny: string }): { actions?: { type: 'button'; text: string }[]; groupId?: string } {
  return {
    ...(opts.approval ? { actions: [{ type: 'button' as const, text: labels.approve }, { type: 'button' as const, text: labels.deny }] } : {}),
    ...(opts.agentId ? { groupId: opts.agentId } : {}),
  }
}

/** Only an approval bounces the Dock icon until answered; other news bounces once. */
export const bounceKind = (approval: boolean): 'critical' | 'informational' => (approval ? 'critical' : 'informational')

export type BannerAction = { kind: 'resolve'; approvalId: string; actionHash: string; resolution: 'allow-once' | 'deny' } | { kind: 'open' }
/**
 * What an `action` event (button index 0 = Approve, 1 = Deny) does. It resolves through the same endpoint and hash check as the card: the approval must still be
 * pending, and a card whose text was cut offers Deny only (the owner has not seen what it would approve), so Approve opens the app instead.
 */
export function bannerAction(index: number, approvalId: string, pending: { approvalId: string; actionHash: string; detailCut?: boolean; inline?: boolean }[]): BannerAction | null {
  if (index !== 0 && index !== 1) return null
  const p = pending.find((x) => x.approvalId === approvalId)
  if (!p) return null // already answered somewhere else
  if (index === 1) return { kind: 'resolve', approvalId, actionHash: p.actionHash, resolution: 'deny' }
  // The server's `inline` flag (inlineOk) is the one place that decides which cards may be approved without the card: anything not explicitly true (forced, taint, policy, strict, other surfaces) opens the app.
  return p.detailCut || p.inline !== true ? { kind: 'open' } : { kind: 'resolve', approvalId, actionHash: p.actionHash, resolution: 'allow-once' }
}

/** Hooks a banner's `action` event (macOS: its Approve and Deny buttons) to `answer`; `done` gets what happened. Pure over the emitter so a test can drive it. */
export function wireBannerActions(note: { on(event: 'action', fn: (e: unknown, index: number) => void): unknown }, approvalId: string, answer: (index: number, approvalId: string) => Promise<BannerAction | null>, done: (act: BannerAction | null) => void): void {
  note.on('action', (_e, index) => { void answer(index, approvalId).then(done, () => done({ kind: 'open' })) })
}

// ---- NM-023: Dock menu ----

export type DockItem = { id: 'new-chat' | 'stop-all' | 'resume' | 'settings'; label: string } | { type: 'separator' }
/** The Dock menu (Messages: New Message): app commands only; Stop All Agents when running, Resume when halted. */
export function dockMenuTemplate(s: { halted: boolean }, labels: { newChat: string; stopAll: string; resume: string; settings: string }): DockItem[] {
  return [
    { id: 'new-chat', label: labels.newChat },
    { type: 'separator' },
    s.halted ? { id: 'resume', label: labels.resume } : { id: 'stop-all', label: labels.stopAll },
    { id: 'settings', label: labels.settings },
  ]
}