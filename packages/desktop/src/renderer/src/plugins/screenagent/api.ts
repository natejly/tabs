import { req } from '../../api'

export interface ScreenAgentStep { id: number; label: string; status: 'running' | 'done' | 'failed'; note?: string }
export interface ScreenAgentRun {
  id: string; agentId: string; bot: string; task: string; by: 'owner' | 'bot'
  status: 'starting' | 'running' | 'done' | 'asked' | 'stopped' | 'denied' | 'blocked' | 'off' | 'limit' | 'timeout' | 'stuck' | 'error'
  summary?: string; said?: string; calls: number; maxCalls: number; actions: number; steps: ScreenAgentStep[]; startedAt: number; endedAt?: number
}

export const screenAgentApi = {
  /** Sends the command into the Bot's chat; the Bot's turn starts the run. */
  start: (agentId: string, task: string) => req<{ run: ScreenAgentRun }>('POST', '/api/screenagent/runs', { agentId, task }),
  runs: (agentId?: string) => req<{ runs: ScreenAgentRun[] }>('GET', `/api/screenagent/runs${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`),
  stop: (id: string) => req<{ stopped: boolean; run: ScreenAgentRun }>('POST', `/api/screenagent/runs/${encodeURIComponent(id)}/stop`),
}
