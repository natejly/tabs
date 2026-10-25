/** Cancelled tasks are never shown: every Task list routes through this. */
export const visibleTasks = <T extends { status: string }>(tasks: T[]): T[] => tasks.filter((t) => t.status !== 'cancelled')
