import type { Agent, Task } from '@boathouse/protocol'

/** A turn in progress: a Bot run, or a coding session / worker (not a shell, not one waiting on the owner, idle between turns or being stopped). */
export const taskBusy = (t: Pick<Task, 'kind' | 'status' | 'idleAt' | 'waitingAt' | 'stalledAt' | 'stoppingAt'>): boolean => t.status === 'running' && t.kind !== 'shell' && !t.idleAt && !t.waitingAt && !t.stalledAt && !t.stoppingAt

/** Ids of everything mid-turn, fed by hub `agent` and `task` events. */
export class BusySet {
  private ids = new Set<string>()
  agent(a: Pick<Agent, 'id' | 'status'>): void { this.set(`a:${a.id}`, a.status !== 'idle') }
  task(t: Pick<Task, 'id' | 'kind' | 'status' | 'idleAt' | 'waitingAt' | 'stalledAt' | 'stoppingAt'>): void { this.set(`t:${t.id}`, taskBusy(t)) }
  private set(k: string, on: boolean): void { if (on) this.ids.add(k); else this.ids.delete(k) }
  get size(): number { return this.ids.size }
}
