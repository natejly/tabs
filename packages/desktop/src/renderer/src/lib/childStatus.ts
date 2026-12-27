import type { Task } from '@boathouse/protocol'
import { presenceLine } from './visibility'

/** Work a Bot still has under way after its turn. Coding sessions (kind 'cli') are delegated, and a job being stopped holds nothing up: its row in Details says how the stop went. */
export const childAtWork = (t: Pick<Task, 'kind' | 'status' | 'stoppingAt'>): boolean => t.status === 'running' && t.kind !== 'cli' && !t.stoppingAt

/** The shimmer line for work still running after the main turn ended: newest child's status, "· +N more" when several run.
 *  Null when nothing is running. Tasks from another chat of the same Bot are skipped. */
export function childStatus(tasks: Task[], agentId: string, sessionId?: string): string | null {
  const run = tasks
    .filter((t) => t.agentId === agentId && childAtWork(t) && !(sessionId && t.sessionId && t.sessionId !== sessionId))
    .sort((a, b) => b.startedAt - a.startedAt)
  if (run.length === 0) return null
  const t = run[0]
  const tail = t.kind === 'subagent' ? t.result?.split('\n').filter((l) => l.trim()).at(-1) : undefined
  const label = presenceLine(true, tail) ?? presenceLine(true, t.title) ?? 'Working in the background'
  return run.length > 1 ? `${label} · +${run.length - 1} more` : label
}
