import { req } from '../../api'

export interface MarkState { turnId: string; mark?: { id: string; note: string } }

const q = (agentId: string, at?: number) => `agentId=${encodeURIComponent(agentId)}${at === undefined ? '' : `&at=${at}`}`

export const insightApi = {
  markFor: (agentId: string, at?: number) => req<MarkState>('GET', `/api/insight/marks/for?${q(agentId, at)}`),
  /** Marks the turn wrong, or removes the mark when it is already there. */
  toggleMark: (agentId: string, at?: number) => req<{ marked: boolean; mark?: { id: string; note: string } }>('POST', '/api/insight/marks', { agentId, ...(at === undefined ? {} : { at }) }),
  setNote: (id: string, note: string) => req<{ ok: true }>('PUT', `/api/insight/marks/${encodeURIComponent(id)}`, { note }),
}
