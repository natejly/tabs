import type { CodeConfig, CodeDiffFile, CodeSession, CodeSummary } from '@boathouse/protocol'
import { req } from '../../api'

// claude-code plugin routes (owner auth). Kept beside the feature instead of in api.ts.
const B = '/api/claude-code'

export interface CodeCandidate { path: string; label: string; lastUsedAt: number }

export const codeApi = {
  summary: () => req<CodeSummary>('GET', `${B}/summary`),
  config: () => req<CodeConfig>('GET', `${B}/config`),
  putConfig: (c: CodeConfig) => req<CodeConfig>('PUT', `${B}/config`, c),
  candidates: () => req<CodeCandidate[]>('GET', `${B}/repos/candidates`),
  addRepo: (path: string) => req<CodeConfig & { repoId: string }>('POST', `${B}/repos`, { path }),
  /** The repo's origin branches (`origin/main`), for the Base select. */
  branches: async (repoId: string) => (await req<{ branches: string[] }>('GET', `${B}/repos/${encodeURIComponent(repoId)}/branches`)).branches,
  session: (id: string) => req<CodeSession>('GET', `${B}/sessions/${id}`),
  stop: (id: string) => req<{ ok: true }>('POST', `${B}/sessions/${id}/stop`),
  term: (id: string, after = 0) => req<{ text: string; next: number; reset: boolean; source: 'pty' | 'log' }>('GET', `${B}/sessions/${id}/term?after=${after}`),
  /** The task's changes against its base, per file with a capped patch. 409 with a plain reason when the folder is gone. */
  diff: (id: string) => req<{ base: string; files: CodeDiffFile[] }>('GET', `${B}/sessions/${id}/diff`),
  /** Diff v2 (owner only). The recorded turns of a session worktree; 409 when it has none of its own. */
  checkpoints: (id: string) => req<{ turns: { turn: number; at: number }[] }>('GET', `${B}/sessions/${id}/checkpoints`),
  turnDiff: (id: string, turn: number) => req<{ base: string; files: CodeDiffFile[] }>('GET', `${B}/sessions/${id}/diff/turn/${turn}`),
  commits: (id: string) => req<{ commits: { sha: string; at: string; subject: string }[] }>('GET', `${B}/sessions/${id}/commits`),
  commitDiff: (id: string, sha: string) => req<{ base: string; files: CodeDiffFile[] }>('GET', `${B}/sessions/${id}/diff/commit/${sha}`),
  /** Put the files back to how they were before `turn` (and any later turn). */
  undoTurn: (id: string, turn: number) => req<{ files: string[] }>('POST', `${B}/sessions/${id}/undo-turn`, { turn }),
}
