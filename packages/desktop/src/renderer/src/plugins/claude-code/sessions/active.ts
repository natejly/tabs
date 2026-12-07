import type { CodeSession } from '@boathouse/protocol'
import { statusOf } from '../status'

/** The Active section's chip: what the session is doing now, in four words. */
export type ActiveKind = 'working' | 'needs' | 'idle' | 'sleeping'
export const ACTIVE_LABEL: Record<ActiveKind, string> = { working: 'Working', needs: 'Needs you', idle: 'Idle', sleeping: 'Sleeping' }
/** Rows shown before "Show all (N)". */
export const ACTIVE_TOP = 5

/** Live means a claude/codex process is attached, or the session is asleep (stale-suspended: resumable, not ended). A settled, discarded or stopped record is history. */
export const isActive = (s: Pick<CodeSession, 'live' | 'sleepingAt' | 'settledAt' | 'discardedAt' | 'state'>): boolean =>
  !s.settledAt && !s.discardedAt && (s.live || (!!s.sleepingAt && s.state !== 'stopped' && s.state !== 'failed'))

export function activeKind(s: Parameters<typeof statusOf>[0] & Pick<CodeSession, 'sleepingAt'>): ActiveKind {
  if (!s.live && s.sleepingAt) return 'sleeping'
  const k = statusOf(s).kind
  return k === 'running' ? 'working' : k === 'needs-you' ? 'needs' : 'idle'
}

/** The last time anything happened on it. */
export const lastActivity = (s: Pick<CodeSession, 'endedAt' | 'startedAt' | 'createdAt' | 'sleepingAt'>): number => Math.max(s.endedAt ?? 0, s.startedAt ?? 0, s.createdAt, s.sleepingAt ?? 0)

/** Every active session: "Needs you" pinned on top, then by last activity, newest first. */
export function activeSessions(list: readonly CodeSession[]): CodeSession[] {
  const rank = (s: CodeSession) => (activeKind(s) === 'needs' ? 0 : 1)
  return list.filter(isActive).sort((a, b) => rank(a) - rank(b) || lastActivity(b) - lastActivity(a))
}

/** A key press as the guard sees it. */
export interface EndKeyInput { key: string; ctrl: boolean; meta: boolean; shift: boolean; alt: boolean; /** The press happened on a session row (not an input, editor or dialog). */ onRow: boolean; /** The target is an input, textarea, select or editable. */ inField: boolean }
/** Delete or Backspace on the focused row ends it. Never off a row, in a field, or with a modifier held. (No Ctrl+C: it stays a copy everywhere.) */
export function isEndKey(i: EndKeyInput): boolean {
  return i.onRow && !i.inField && !i.ctrl && !i.meta && !i.shift && !i.alt && (i.key === 'Delete' || i.key === 'Backspace')
}

/** The confirmation words for ending `titles`, of which `working` are mid-turn; undefined when nothing needs asking. */
export function endConfirm(titles: string[], working: number): string | undefined {
  if (!working) return undefined
  if (titles.length === 1) return `End ${titles[0]}? It's in the middle of a turn`
  return `End ${titles.length} sessions? ${working === titles.length ? 'All are' : `${working} are`} in the middle of a turn`
}
