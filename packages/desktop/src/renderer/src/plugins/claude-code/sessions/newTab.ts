import { CODE_LOCAL_MACHINE, isSnoozed, type CodeSession } from '@boathouse/protocol'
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

/** Another computer's name when the session runs there. */
const elsewhere = (s: CodeSession): string | undefined => s.peer?.label ?? (s.machineId && s.machineId !== CODE_LOCAL_MACHINE ? s.machineLabel : undefined)

/** The coding sessions as New tab rows, in that order and newest first inside each. Settled and snoozed ones carry no `rank`: only typing finds them. */
export function newTabSessions(list: readonly CodeSession[], now = Date.now(), repos: ReadonlyMap<string, string> = new Map()): BoxSession[] {
  return list.map((s): BoxSession => {
    const pill = sessionPill(s), where = [repos.get(s.repoId), elsewhere(s)].filter(Boolean).join(' · ')
    return {
      id: s.id, botId: s.agentId, title: s.title || s.prompt.slice(0, 60), status: s.live ? 'running' : s.error ? 'failed' : 'done', startedAt: at(s),
      ...(where ? { repo: where } : {}),
      dot: pill?.kind === 'working' || pill?.kind === 'connecting' ? 'run' : pill?.tone ?? 'idle',
      ...(pill ? { pill: { label: pill.label, tone: pill.tone } } : {}),
      ...(s.settledAt || s.discardedAt || isSnoozed(s, now) ? {} : { rank: rankOf(s) }),
    }
  }).sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9) || b.startedAt - a.startedAt)
}
