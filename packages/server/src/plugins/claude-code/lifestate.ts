import { env as clock, type Rec } from './store.js'

// The pure rules of snooze wake and automatic settling (no runner import, so a test can load them alone).

/** The snooze ended (time passed, or it asked for the owner, failed or got a message): back in the list, flagged unread with a Woke pill. */
export function wake(s: Rec): boolean {
  if (!s.snoozedUntil) return false
  delete s.snoozedUntil
  s.wokeAt = clock.now()
  s.unreadAt = s.wokeAt
  return true
}

export interface SettleRules { days: number; onMerge: boolean; keepPrs: boolean }
/** True when automatic settling should settle this session now. Running work, a question or approval waiting for the owner, pinned, snoozed, archived or "never" sessions are never settled. */
export function autoSettleDue(s: Pick<Rec, 'createdAt'> & Partial<Pick<Rec, 'live' | 'waiting' | 'phase' | 'settledAt' | 'archivedAt' | 'discardedAt' | 'pinnedAt' | 'snoozedUntil' | 'autoSettle' | 'result' | 'endedAt' | 'startedAt' | 'linkedPrs'>>, r: SettleRules, now: number): boolean {
  if (s.live || s.waiting || s.phase === 'running' || s.phase === 'needs_you' || s.settledAt || s.archivedAt || s.discardedAt || s.pinnedAt || s.autoSettle === 'never') return false
  if (s.snoozedUntil && s.snoozedUntil > now) return false
  if (s.linkedPrs?.some((p) => p.watch)) return false // settling ends the watch: a watched pull request holds its session until it merges or closes
  const pr = s.result?.pr
  if (r.onMerge && (pr?.state === 'merged' || pr?.state === 'closed')) return true
  if (r.days > 0 && now - (s.endedAt ?? s.startedAt ?? s.createdAt) > r.days * 86_400_000) return !(r.keepPrs && pr)
  return false
}

