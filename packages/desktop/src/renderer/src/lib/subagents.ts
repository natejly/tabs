import type { Task } from '@boathouse/protocol'

const RECENT = 8

/** Running subagents, then the newest finished ones. */
export function subagentRows<T extends Pick<Task, 'id' | 'kind' | 'status' | 'startedAt'>>(tasks: T[], recent = RECENT): T[] {
  const mine = tasks.filter((t) => t.kind === 'subagent')
  const byNew = (a: T, b: T) => b.startedAt - a.startedAt || (a.id < b.id ? -1 : 1)
  const running = mine.filter((t) => t.status === 'running').sort(byNew)
  const done = mine.filter((t) => t.status !== 'running').sort(byNew).slice(0, recent)
  return [...running, ...done]
}
