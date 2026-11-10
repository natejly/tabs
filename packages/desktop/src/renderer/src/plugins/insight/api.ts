import { req } from '../../api'

export interface InsightJob { id: string; name: string; botId: string; botName: string; prompt: string; note?: string; createdAt: number; lastRunAt?: number; recent: { finished: number; total: number } }
export interface MarkState { turnId: string; mark?: { id: string; note: string } }

const q = (agentId: string, at?: number) => `agentId=${encodeURIComponent(agentId)}${at === undefined ? '' : `&at=${at}`}`

export const insightApi = {
  markFor: (agentId: string, at?: number) => req<MarkState>('GET', `/api/insight/marks/for?${q(agentId, at)}`),
  /** Marks the turn wrong, or removes the mark when it is already there. */
  toggleMark: (agentId: string, at?: number) => req<{ marked: boolean; mark?: { id: string; note: string } }>('POST', '/api/insight/marks', { agentId, ...(at === undefined ? {} : { at }) }),
  setNote: (id: string, note: string) => req<{ ok: true }>('PUT', `/api/insight/marks/${encodeURIComponent(id)}`, { note }),
  jobs: () => req<InsightJob[]>('GET', '/api/insight/jobs'),
  saveJob: (agentId: string, name: string) => req<InsightJob>('POST', '/api/insight/jobs', { agentId, name }),
  renameJob: (id: string, name: string) => req<InsightJob>('PATCH', `/api/insight/jobs/${encodeURIComponent(id)}`, { name }),
  deleteJob: (id: string) => req<{ ok: true }>('DELETE', `/api/insight/jobs/${encodeURIComponent(id)}`),
  runJob: (id: string) => req<{ runId: string; agentId: string }>('POST', `/api/insight/jobs/${encodeURIComponent(id)}/run`),
  /** Builds the report and saves it as a file in the main Bot's Library, so it opens like any file. */
  report: (days: number) => req<{ id: string; name: string; version: number; agentId: string }>('POST', '/api/insight/report', { days }),
}
