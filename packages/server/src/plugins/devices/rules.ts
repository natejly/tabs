import type { Entry } from '@boathouse/protocol'

export type PingReason = 'approval' | 'text' | 'error' | 'handoff' | 'report' | 'task'

const ID = /^[A-Za-z0-9_-]{1,64}$/

/**
 * Which entries buzz the phone. Approvals, failures, finished background jobs, a file handoff,
 * a routine report, and a finished task. The phone never gets the text itself.
 * Shell finishes stay quiet: every command would buzz.
 */
export function pingReason(e: Entry): PingReason | null {
  const b = e.body
  if (b.kind === 'approval' && b.status === 'pending') return 'approval'
  if (b.kind === 'widget' && b.type === 'computer.delivered') return 'handoff'
  if (b.kind === 'routine_report' && !b.held) return 'report'
  if (b.kind === 'task_event' && b.event === 'failed') return 'error'
  if (b.kind === 'task_event' && b.event === 'finished' && b.taskKind !== 'shell') return 'task'
  if (b.kind === 'assistant_text' && b.proactive?.source === 'task' && !b.held && !b.streaming) return 'text'
  if (b.kind === 'error' && /fail|limit/i.test(b.message)) return 'error'
  return null
}

/** ntfy Click target. An https serve origin uses /open (the app link is the fallback). Ids only. */
export function phoneClick(origin: string | undefined, agentId: string, entryId: string): string {
  const app = `boathouse://chat/${agentId}?entry=${entryId}`
  if (!origin || !ID.test(agentId) || !ID.test(entryId)) return app
  let u: URL
  try { u = new URL(origin) } catch { return app }
  if (u.protocol !== 'https:') return app
  return `${u.origin}/open?agent=${agentId}&entry=${entryId}`
}
