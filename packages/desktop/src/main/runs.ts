// Who is working and on which tool. Pure: no electron imports. Never reads tool input or thread text.
import type { AgentStatus } from '@boathouse/protocol'

export interface RunTrack { startedAt: number; tool: string | null; step: number; seen: Set<string> }

export function trackStatus(runs: Map<string, RunTrack>, agentId: string, status: AgentStatus, now: number): void {
  if (status === 'idle') runs.delete(agentId)
  else if (!runs.has(agentId)) runs.set(agentId, { startedAt: now, tool: null, step: 0, seen: new Set() })
}

/** True when a new step began. A late call or a card outside a turn never starts a run; a running to done update is not a step. */
export function trackTool(runs: Map<string, RunTrack>, agentId: string, toolUseId: string, name: string, now: number): boolean {
  const r = runs.get(agentId)
  if (!r || r.seen.has(toolUseId)) return false
  r.seen.add(toolUseId)
  r.step++
  r.tool = name
  return true
}
