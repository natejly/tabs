// Who is working and on which tool. Pure: no electron imports. Never reads tool input or thread text.
import type { AgentStatus, NotchRun } from '@boathouse/protocol'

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

const TOOL = /^[\w.:-]{1,64}$/
const clean = (s: string): string => Array.from(s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 60).join('') || 'Bot'

export function notchRun(w: { live: boolean; halted: boolean; agents: Map<string, { name: string; status: AgentStatus }>; runs: Map<string, RunTrack>; approvals: Set<string> }): NotchRun | null {
  if (!w.live || w.halted) return null
  // ponytail: one Bot shown when several work; add a count if that proves misleading.
  let pick: RunTrack | null = null
  let id = ''
  for (const [k, r] of w.runs) {
    if (!w.agents.has(k)) continue
    if (!pick || r.startedAt > pick.startedAt || (r.startedAt === pick.startedAt && r.step > pick.step)) { pick = r; id = k }
  }
  const pendingApprovals = w.approvals.size
  if (!pick && !pendingApprovals) return null
  return {
    agentName: pick ? clean(w.agents.get(id)!.name) : null,
    tool: pick?.tool && TOOL.test(pick.tool) ? pick.tool : null,
    step: pick ? pick.step : 0,
    startedAt: pick ? pick.startedAt : null,
    pendingApprovals,
    approvalId: w.approvals.values().next().value ?? null,
  }
}
