import type { CodeSession } from '@boathouse/protocol'

/** The composer's secondary controls fold into a "More composer controls" menu below this width. */
export const COMPACT_COMPOSER_PX = 620
export const compactComposer = (width: number | null): boolean => width !== null && width > 0 && width < COMPACT_COMPOSER_PX

/** The optional branch toolbar stays out of the composer unless explicitly enabled. */
export function contextStripShows(s: Pick<CodeSession, 'turns' | 'vcs'>, keep: boolean): boolean {
  return s.vcs !== 'none' && keep
}

/** What the workspace chip says: where the session's files are. */
export function workspaceLabel(s: Pick<CodeSession, 'scratch' | 'vcs'>, worktree: boolean | undefined): string {
  return s.scratch ? 'Scratch folder' : s.vcs === 'none' ? 'Plain folder' : worktree ? 'Worktree' : 'Local checkout'
}
