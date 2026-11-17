export function subagentsRunning(tasks: { agentId: string; kind: string; status: string }[], agentId: string): boolean {
  return tasks.some((t) => t.agentId === agentId && t.kind === 'subagent' && t.status === 'running')
}

/** A Bot's computer exists once its box is created; 'absent' and 'unavailable' mean there is nothing to show yet. */
export const boxExists = (state?: string): boolean => state === 'running' || state === 'stopped'
