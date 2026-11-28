/** Cancelled tasks are never shown: every Task list routes through this. */
export const visibleTasks = <T extends { status: string }>(tasks: T[]): T[] => tasks.filter((t) => t.status !== 'cancelled')

/** Failed work the owner can still retry once. */
export const canRetry = (t: { status: string; retryable?: boolean; retriedAt?: number }): boolean => t.status === 'failed' && !!t.retryable && !t.retriedAt

/** The one word for a worker: failed, stalled, needs you, idle, else its status. Shared by the pane, the Coding tab and Dev. */
export const workerState = (t: { status: string; retryable?: boolean; retriedAt?: number; stalledAt?: number; waitingAt?: number; idleAt?: number }): string =>
  canRetry(t) ? 'failed' : t.stalledAt ? 'stalled' : t.waitingAt ? 'needs you' : t.idleAt ? 'idle' : t.status
