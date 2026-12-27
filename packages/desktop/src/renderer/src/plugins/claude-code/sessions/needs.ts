import { addNeedsSource, type Stop } from '../../../lib/needsNext'
import { codeApi } from '../api'
import { currentSessionId } from './actions'
import { stateOf } from './model'
import { openCode } from './openCode'
import { isUnread } from './pills'

/** Coding sessions that wait on the owner or finished unread, for the "next that needs you" key. */
export const addCodingNeeds = (): (() => void) => addNeedsSource(async () => (await codeApi.sessions({ settled: false })).flatMap((s): Stop[] => {
  const asks = stateOf(s) === 'needs-you'
  if (!asks && !isUnread(s)) return []
  const approval = s.waiting?.kind === 'approval' ? s.waiting.approvalId : undefined
  return [{ key: approval ? `approval:${approval}` : `code:${s.id}`, rank: asks ? 0 : 1, at: s.endedAt ?? s.startedAt ?? s.createdAt, prefer: true, here: currentSessionId() === s.id,
    open: () => { openCode(s, s.agentId); if (isUnread(s)) void codeApi.unread(s.id, false).catch(() => undefined) } }]
}))
