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
}
