import type { CodeSession } from '@boathouse/protocol'
import { req } from '../../../api'

/** The owner's session delete. `purge` also deletes Claude Code's own transcript of it; the server never does that for an adopted session's original. */
export const deleteUrl = (id: string, purge = false): string => `/api/claude-code/sessions/${encodeURIComponent(id)}${purge ? '?purge=1' : ''}`
export const deleteSession = (id: string, purge = false): Promise<{ ok: true }> => req<{ ok: true }>('DELETE', deleteUrl(id, purge))
/** Only Claude Code keeps a transcript of its own that Tabs can delete. */
export const canPurge = (s: Pick<CodeSession, 'engine'>): boolean => (s.engine ?? 'claude-code') === 'claude-code'
