import type { Entry } from '@boathouse/protocol'

export type PingReason = 'approval' | 'text' | 'error'

/**
 * Which entries buzz the phone. Same rule as `notificationFor` in packages/desktop/src/main/logic.ts (keep them in step):
 * approvals, failures, and finished background jobs. The phone never gets the text itself.
 */
export function pingReason(e: Entry): PingReason | null {
  const b = e.body
  if (b.kind === 'approval' && b.status === 'pending') return 'approval'
  if (b.kind === 'task_event' && b.event === 'failed') return 'error'
  if (b.kind === 'task_event' && b.event === 'finished' && b.taskKind === 'subagent') return 'text'
  if (b.kind === 'assistant_text' && b.proactive?.source === 'task' && !b.held && !b.streaming) return 'text'
  if (b.kind === 'error' && /fail|limit/i.test(b.message)) return 'error'
  return null
}
