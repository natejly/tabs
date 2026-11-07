export const CLOCK_AFTER_MS = 10_000
export const QUIET_AFTER_MS = 60_000
/** How often the status line re-reads the clock; the shown text moves in steps of 5 s, then whole minutes. */
export const CLOCK_TICK_MS = 5_000

interface ClockIn { now: number; /** When the owner's message started this turn; unknown = no clock. */ turnStart?: number; /** Last entry, delta or activity event for this Bot. */ lastActivity?: number; /** When this status line first appeared: a floor for the quiet time, so a turn that starts long after the last entry (a wake, a routine) does not open on "No update for 3h". */ shownAt?: number; offline?: boolean }
/** `suffix` is shown after the status text (hidden from screen readers); `spoken` is what a live region may announce, and changes only when the state does. `replace` swaps the whole status. */
export interface ClockOut { suffix: string; spoken: string; replace?: string }

const age = (ms: number): string => (ms < 60_000 ? `${Math.floor(ms / 5000) * 5}s` : `${Math.floor(ms / 60_000)}m`)

/** Elapsed time after 10 s ("Thinking · 40s"), "No update for 1m" after 60 s without any activity (not "stalled": a long tool or silent thinking is normal), and "Waiting for connection" when the stream is down. */
export function statusClock({ now, turnStart, lastActivity, shownAt, offline }: ClockIn): ClockOut {
  if (offline) return { replace: 'Waiting for connection', suffix: '', spoken: 'Waiting for connection' }
  const elapsed = turnStart === undefined ? 0 : now - turnStart
  const quiet = lastActivity === undefined ? 0 : now - Math.max(lastActivity, shownAt ?? 0)
  const parts: string[] = []
  if (elapsed >= CLOCK_AFTER_MS) parts.push(age(elapsed))
  const stale = quiet >= QUIET_AFTER_MS
  if (stale) parts.push(`No update for ${age(quiet)}`)
  return { suffix: parts.map((p) => ` · ${p}`).join(''), spoken: stale ? 'No update for over a minute' : '' }
}

interface E { createdAt: number; sessionId?: string; body: { kind: string; initiator?: string } }
/** Crews: start of the turn on screen, the newest owner message in this session. */
export function turnStartedAt(entries: E[], sessionId?: string): number | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!
    if (e.body.kind === 'user_message' && e.body.initiator === 'user' && (!sessionId || !e.sessionId || e.sessionId === sessionId)) return e.createdAt
  }
  return undefined
}

/** Newest sign of life: the live event time kept by the app, else the newest entry of this session. */
export function lastActivityAt(entries: E[], sessionId: string | undefined, live: number | undefined): number | undefined {
  const last = entries.findLast((e) => !sessionId || !e.sessionId || e.sessionId === sessionId)?.createdAt
  return live === undefined ? last : last === undefined ? live : Math.max(live, last)
}

/** A Bot's live owner turn: when the oldest message it is answering was sent (`answering` is oldest first, so a steered turn keeps counting from its start). A routine, wake or task turn has no owner message: undefined, so no elapsed text. */
export function answeringStartedAt(entries: { entryId?: string; createdAt: number }[], answering?: string[]): number | undefined {
  const id = answering?.[0]
  return id === undefined ? undefined : entries.findLast((e) => e.entryId === id)?.createdAt
}
