import type { CodeSession } from '@boathouse/protocol'
import { req } from '../../../api'
import { dropDraft } from '../../../lib/composerDrafts'
import { codeviewSession } from '../../../lib/codeNote'
import { stageDispatch, stageGet } from '../../../lib/stage'
import { sessionDraftKey } from '../tab/draftKey'
import { forgetSession } from '../tab/readCache'
import { forgetKept } from '../tab/viewKeep'

/** What this window holds of a deleted session goes with it: its tab, its Diff, Files and other views, and what was read of it. */
function dropLocal(id: string): void {
  dropDraft(sessionDraftKey(id))
  for (const i of stageGet().items) if ((i.kind === 'code' && i.ref === id) || (i.kind === 'codeview' && codeviewSession(i.ref) === id)) stageDispatch({ t: 'close', id: i.id })
  forgetSession(id); forgetKept(id)
}

/** The owner's session delete. `purge` also deletes Claude Code's own transcript of it; the server never does that for an adopted session's original. */
export const deleteUrl = (id: string, purge = false, worktree?: boolean): string => { const q = [purge ? 'purge=1' : '', worktree === undefined ? '' : `worktree=${worktree ? 'remove' : 'keep'}`].filter(Boolean).join('&'); return `/api/claude-code/sessions/${encodeURIComponent(id)}${q ? `?${q}` : ''}` }
/** `worktree`: remove the session's worktree and branch with it (the server still keeps anything that holds work) or leave them; omitted follows Settings. */
export const deleteSession = (id: string, purge = false, worktree?: boolean): Promise<{ ok: true }> => req<{ ok: true }>('DELETE', deleteUrl(id, purge, worktree)).then((r) => { dropLocal(id); return r })
/** A session that has a worktree of its own to offer removing (the server checks that nothing is lost). */
export const hasWorktree = (s: Pick<CodeSession, 'branch' | 'vcs' | 'scratch' | 'machineId'>): boolean => !!s.branch && s.vcs !== 'none' && !s.scratch
/** Only Claude Code keeps a transcript of its own that Tabs can delete. */
export const canPurge = (s: Pick<CodeSession, 'engine'>): boolean => (s.engine ?? 'claude-code') === 'claude-code'
