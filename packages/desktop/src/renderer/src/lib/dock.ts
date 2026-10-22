import type { ComponentType } from 'react'
import type { IconName } from '../components/icons'

export interface DockControl { id: string; label: string; icon?: IconName; danger?: boolean; /** Toggle state for aria-pressed (Mute). */ pressed?: boolean; run(): void }
export interface DockSession {
  /** Stable per session, e.g. 'meetings:<meetingId>', 'talk', 'claude-code:<sessionId>'. */
  id: string
  /** Plugin id, for grouping and tests ('meetings' | 'voice' | 'claude-code' | ...). */
  plugin: string
  icon: IconName
  /** Short name: "Weekly sync", "Talking with Nova". */
  label: string
  /** Live one-liner. A function gets the current time so timers need no per-second updates from the plugin. */
  status: string | ((now: number) => string)
  /** Dot colour on the icon: 'rec' (red, recording), 'live' (working green), 'busy' (warn). */
  tone?: 'rec' | 'live' | 'busy'
  controls: DockControl[]
  /** Extra live detail rendered under the status (mic level, latency HUD). */
  Detail?: ComponentType
  /** That plugin's settings, rendered in a collapsible "Settings" section. */
  Settings?: ComponentType
}

// Immutable array, replaced on every change: useSyncExternalStore needs a stable snapshot between changes.
let sessions: readonly DockSession[] = []
const subs = new Set<() => void>()
const set = (next: readonly DockSession[]) => { sessions = next; subs.forEach((f) => f()) }

/** Add a live session, or replace the one with the same id (keeps its place in the stack). */
export function registerSession(s: DockSession): void {
  set(sessions.some((x) => x.id === s.id) ? sessions.map((x) => (x.id === s.id ? s : x)) : [...sessions, s])
}
/** Merge a patch into a live session; a no-op when the id is not registered. */
export function updateSession(id: string, patch: Partial<Omit<DockSession, 'id'>>): void {
  if (sessions.some((x) => x.id === id)) set(sessions.map((x) => (x.id === id ? { ...x, ...patch } : x)))
}
/** Remove a session; a no-op when the id is not registered. */
export function clearSession(id: string): void {
  if (sessions.some((x) => x.id === id)) set(sessions.filter((x) => x.id !== id))
}
/** Sessions in insertion order; the same reference until something changes. */
export const getSessions = (): readonly DockSession[] => sessions
export function subscribe(cb: () => void): () => void {
  subs.add(cb)
  return () => { subs.delete(cb) }
}
