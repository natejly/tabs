import type { Entry } from '@boathouse/protocol'

export type PingReason = 'approval' | 'text' | 'error'

/**
 * Which entries buzz the phone. Same rule as `notificationFor` in packages/desktop/src/main/logic.ts (keep them in step);
 * the phone never gets the text itself, so this only decides whether, not what.
 */
export function pingReason(e: Entry): PingReason | null {
  const b = e.body
  if (b.kind === 'approval' && b.status === 'pending') return 'approval'
  if (b.kind === 'assistant_text' && b.proactive && !b.held && !b.streaming) return 'text'
  if (b.kind === 'error' && b.message.startsWith('Daily spend limit')) return 'error'
  return null
}
