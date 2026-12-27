import type { Task } from '@boathouse/protocol'

/** Work a Bot still has under way after its turn. Coding sessions (kind 'cli') are delegated, and a job being stopped holds nothing up: the row above the message box (plugins/workers) says how the stop went. */
export const childAtWork = (t: Pick<Task, 'kind' | 'status' | 'stoppingAt'>): boolean => t.status === 'running' && t.kind !== 'cli' && !t.stoppingAt
