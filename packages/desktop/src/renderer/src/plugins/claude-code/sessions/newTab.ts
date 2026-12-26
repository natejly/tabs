import { isSnoozed, type CodeSession } from '@boathouse/protocol'
import type { BoxSession } from '../../../lib/openBox'
import { at } from './model'
import { isUnread, sessionPill } from './pills'

/** Order on the New tab: what needs the owner, then what finished and was not opened yet, then live work, then the rest. */
const rankOf = (s: CodeSession): number => {
  const k = sessionPill(s)?.kind
  if (k === 'needs' || k === 'plan' || k === 'failed') return 0
  if (isUnread(s)) return 1
  return k ? 2 : 3
}

/** The coding sessions as New tab rows, in that order and newest first inside each. Settled and snoozed ones carry no `rank`: only typing finds them. */
export function newTabSessions(list: readonly CodeSession[], now = Date.now()): BoxSession[] {
  return list.map((s): BoxSession => {
    const pill = sessionPill(s)
    return {
      id: s.id, botId: s.agentId, title: s.title || s.prompt.slice(0, 60), status: s.live ? 'running' : s.error ? 'failed' : 'done', startedAt: at(s),
      ...(pill ? { pill: { label: pill.label, tone: pill.tone } } : {}),
      ...(s.settledAt || s.discardedAt || isSnoozed(s, now) ? {} : { rank: rankOf(s) }),
    }
  }).sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9) || b.startedAt - a.startedAt)
}
