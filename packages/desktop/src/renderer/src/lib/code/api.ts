import type { CodeConfig, CodeNeedsConfirm, CodeDiffFile, CodeEvent, CodeMergeJob, CodeSession, CodeSummary } from '@grokbot/protocol'
import { req } from '../../api'

// claude-code plugin routes (owner auth). Kept beside the feature instead of in api.ts.
const B = '/api/claude-code'
const arr = <T>(x: unknown, key: string): T[] => (Array.isArray(x) ? (x as T[]) : ((x as Record<string, T[]> | null)?.[key] ?? []))

export interface CodeStartBody { repoId: string; worktree: 'new' | 'none' | string; branch?: string; prompt: string; title?: string; agentId?: string; model?: string; resume?: string; confirm?: boolean }
export interface CodeCandidate { path: string; label: string; lastUsedAt: number }
export interface CodeWorktree { path: string; branch: string; head: string }

export const codeApi = {
  summary: () => req<CodeSummary>('GET', `${B}/summary`),
  config: () => req<CodeConfig>('GET', `${B}/config`),
  putConfig: (c: CodeConfig) => req<CodeConfig>('PUT', `${B}/config`, c),
  candidates: () => req<CodeCandidate[]>('GET', `${B}/repos/candidates`),
  addRepo: (path: string) => req<CodeConfig & { repoId: string }>('POST', `${B}/repos`, { path }),
  worktrees: async (repoId: string) => arr<CodeWorktree>(await req('GET', `${B}/repos/${encodeURIComponent(repoId)}/worktrees`), 'worktrees'),
  sessions: async () => arr<CodeSession>(await req('GET', `${B}/sessions`), 'sessions'),
  session: (id: string) => req<CodeSession>('GET', `${B}/sessions/${id}`),
  start: (b: CodeStartBody) => req<CodeSession | CodeNeedsConfirm>('POST', `${B}/sessions`, b),
  steer: (id: string, text: string, priority: 'now' | 'next' = 'now') => req<unknown>('POST', `${B}/sessions/${id}/steer`, { text, priority }),
  interrupt: (id: string) => req<unknown>('POST', `${B}/sessions/${id}/interrupt`),
  stop: (id: string) => req<unknown>('POST', `${B}/sessions/${id}/stop`),
  resume: (id: string, prompt?: string, confirm?: boolean) => req<CodeSession | CodeNeedsConfirm>('POST', `${B}/sessions/${id}/resume`, { ...(prompt ? { prompt } : {}), ...(confirm ? { confirm } : {}) }),
  remove: (id: string) => req<unknown>('DELETE', `${B}/sessions/${id}`),
  events: async (id: string, after = 0, limit = 1000) => arr<CodeEvent>(await req('GET', `${B}/sessions/${id}/events?after=${after}&limit=${limit}`), 'events'),
  diff: async (id: string) => arr<CodeDiffFile>(await req('GET', `${B}/sessions/${id}/diff`), 'files'),
  merges: async () => arr<CodeMergeJob>(await req('GET', `${B}/merges`), 'merges'),
  queueMerge: (sessionId: string, mode: 'qa' | 'merge') => req<CodeMergeJob>('POST', `${B}/merges`, { sessionId, mode }),
  push: (id: string) => req<unknown>('POST', `${B}/merges/${id}/push`),
  removeMerge: (id: string) => req<unknown>('DELETE', `${B}/merges/${id}`),
}
