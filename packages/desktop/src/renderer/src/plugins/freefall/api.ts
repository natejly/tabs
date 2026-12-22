import { req } from '../../api'

export interface FreefallStep { id: number; label: string; status: 'running' | 'done' | 'failed'; note?: string }
export interface FreefallRun {
  id: string; agentId: string; bot: string; task: string; by: 'owner' | 'bot'
  status: 'starting' | 'running' | 'done' | 'asked' | 'stopped' | 'denied' | 'blocked' | 'max_turns' | 'timeout' | 'stuck' | 'error'
  summary?: string; said?: string; turns: number; actions: number; steps: FreefallStep[]; startedAt: number; endedAt?: number
}

export const freefallApi = {
  /** Sends the command into the Bot's chat; the Bot's turn starts the run. */
  start: (agentId: string, task: string) => req<{ run: FreefallRun }>('POST', '/api/freefall/runs', { agentId, task }),
  runs: (agentId?: string) => req<{ runs: FreefallRun[] }>('GET', `/api/freefall/runs${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`),
  stop: (id: string) => req<{ stopped: boolean; run: FreefallRun }>('POST', `/api/freefall/runs/${encodeURIComponent(id)}/stop`),
}
