import type { CodeSession } from '@boathouse/protocol'
import { req } from '../../../api'
import { dropDraft } from '../../../lib/composerDrafts'
import { sessionDraftKey } from '../tab/draftKey'

/** The owner's session delete. `purge` also deletes Claude Code's own transcript of it; the server never does that for an adopted session's original. */
export const deleteUrl = (id: string, purge = false, worktree?: boolean): string => { const q = [purge ? 'purge=1' : '', worktree === undefined ? '' : `worktree=${worktree ? 'remove' : 'keep'}`].filter(Boolean).join('&'); return `/api/claude-code/sessions/${encodeURIComponent(id)}${q ? `?${q}` : ''}` }
/** `worktree`: remove the session's worktree and branch with it (the server still keeps anything that holds work) or leave them; omitted follows Settings. */
export const deleteSession = (id: string, purge = false, worktree?: boolean): Promise<{ ok: true }> => req<{ ok: true }>('DELETE', deleteUrl(id, purge, worktree)).then((r) => { dropDraft(sessionDraftKey(id)); return r })
/** A session that has a worktree of its own to offer removing (the server checks that nothing is lost). */
export const hasWorktree = (s: Pick<CodeSession, 'branch' | 'vcs' | 'scratch' | 'machineId'>): boolean => !!s.branch && s.vcs !== 'none' && !s.scratch
/** Only Claude Code keeps a transcript of its own that Tabs can delete. */
export const canPurge = (s: Pick<CodeSession, 'engine'>): boolean => (s.engine ?? 'claude-code') === 'claude-code'
