import type { Task } from '@boathouse/protocol'

/** A coding session or worker doing a turn right now. Shells (a dev server) never hold the Mac awake, and a task waiting on the owner, idle between turns or being stopped does not either. */
export const isBusyTask = (t: Pick<Task, 'kind' | 'status' | 'idleAt' | 'waitingAt' | 'stalledAt' | 'stoppingAt'>): boolean => t.status === 'running' && t.kind !== 'shell' && !t.idleAt && !t.waitingAt && !t.stalledAt && !t.stoppingAt

/** Keeps `busy` equal to the set of busy task ids as task updates arrive. */
export function trackBusyTask(busy: Set<string>, t: Pick<Task, 'id' | 'kind' | 'status' | 'idleAt' | 'waitingAt' | 'stalledAt' | 'stoppingAt'>): void {
  if (isBusyTask(t)) busy.add(t.id)
  else busy.delete(t.id)
}

/** Hold the blocker while the setting is on and any Bot run or coding session turn is in progress. Pure. */
export const wantAwake = (keepAwake: boolean, runs: number, tasks = 0): boolean => keepAwake && runs + tasks > 0

/** Starts/stops the blocker only on a change of want. */
export function makeAwakeHold(start: () => number, stop: (id: number) => void): (want: boolean) => void {
  let id: number | undefined
  return (want) => {
    if (want && id === undefined) id = start()
    else if (!want && id !== undefined) { stop(id); id = undefined }
  }
}
