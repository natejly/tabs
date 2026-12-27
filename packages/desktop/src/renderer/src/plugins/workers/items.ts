import type { Task } from '@boathouse/protocol'
import { t } from '../../../../shared/i18n'
import { oneLine, type WorkItem, type WorkKind } from '../../lib/backgroundWork'
import { stopState, workerState } from '../../lib/tasks'

const KIND: Partial<Record<Task['kind'], WorkKind>> = { subagent: 'agent', shell: 'command', build: 'command' }
/** A follow-up queues behind the run it continues, so a worker is one item however many runs it has waiting. */
const worker = (k: Task): string => k.worker ?? k.id

/** This chat's background tasks still running: not one the turn waits for, not another chat's, and not a coding session (a card in the chat with its own controls). */
export const workerRuns = (tasks: readonly Task[], agentId: string, sessionId?: string): Task[] =>
  tasks.filter((k) => k.agentId === agentId && k.status === 'running' && k.kind !== 'cli' && !k.foreground && !(sessionId && k.sessionId && k.sessionId !== sessionId))

/** The runs one item stands for, oldest first. */
export const runsOf = (runs: readonly Task[], id: string): Task[] => runs.filter((k) => worker(k) === id).sort((a, b) => a.startedAt - b.startedAt)

export function workerItems(runs: readonly Task[], o: { /** A run's model as the owner reads it. */ model?: (id: string) => string; dev?: boolean } = {}): WorkItem[] {
  return [...new Set(runs.map(worker))].map((id): WorkItem => {
    const all = runsOf(runs, id), first = all[0]!, last = all.at(-1)!, state = workerState(first), stop = stopState(first)
    const note = [state === 'stalled' ? t('Stalled') : state === 'needs you' ? t('Needs you') : state === 'idle' ? t('Idle') : '', last.model && o.model ? o.model(last.model) : '', o.dev && first.pid ? t('pid {n}', { n: first.pid }) : ''].filter(Boolean).join(' \u00b7 ')
    return { id, kind: KIND[first.kind] ?? 'task', label: oneLine(last.title), startedAt: first.startedAt, ...(note ? { note } : {}), ...(first.kind === 'subagent' ? { opens: true } : {}), ...(stop ? { stop: stop === 'stopping' ? stop : 'unconfirmed' } : {}) }
  }).sort((a, b) => a.startedAt! - b.startedAt!)
}
