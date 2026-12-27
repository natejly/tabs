/** Cancelled tasks are never shown: every Task list routes through this. */
export const visibleTasks = <T extends { status: string }>(tasks: T[]): T[] => tasks.filter((t) => t.status !== 'cancelled')

/** Failed work the owner can still retry once. */
export const canRetry = (t: { status: string; retryable?: boolean; retriedAt?: number }): boolean => t.status === 'failed' && !!t.retryable && !t.retriedAt

/** A stop the Bot's computer has not confirmed: on its way, or tried without an answer (the server keeps trying; pressing again tries now). */
export const stopState = (t: { status: string; stoppingAt?: number; stopFailedAt?: number }): 'stopping' | 'may still be running' | undefined =>
  t.status !== 'running' || !t.stoppingAt ? undefined : t.stopFailedAt ? 'may still be running' : 'stopping'

/** The one word for a worker: failed, stopping, stalled, needs you, idle, else its status. Shared by the pane, the Coding tab and Dev. */
export const workerState = (t: { status: string; retryable?: boolean; retriedAt?: number; stalledAt?: number; waitingAt?: number; idleAt?: number; stoppingAt?: number; stopFailedAt?: number }): string =>
  canRetry(t) ? 'failed' : stopState(t) ?? (t.stalledAt ? 'stalled' : t.waitingAt ? 'needs you' : t.idleAt ? 'idle' : t.status)
