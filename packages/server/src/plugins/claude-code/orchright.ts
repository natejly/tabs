import type { Rec } from './store.js'

/** One level deep, and never for an outside agent's session (untrusted from its first word). */
export const canOrchestrate = (s: Pick<Rec, 'delegatedBy' | 'parent' | 'taintSources'>): boolean => !s.delegatedBy && !s.parent?.agentId?.startsWith('outside:') && !s.taintSources?.includes('outside-agent')
