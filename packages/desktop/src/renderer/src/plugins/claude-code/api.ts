import type { CodeConfig, CodeEvent, CodeSession, CodeSummary } from '@boathouse/protocol'
import { req } from '../../api'

// claude-code plugin routes (owner auth). Kept beside the feature instead of in api.ts.
const B = '/api/claude-code'
const arr = <T>(x: unknown, key: string): T[] => (Array.isArray(x) ? (x as T[]) : ((x as Record<string, T[]> | null)?.[key] ?? []))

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
  events: async (id: string, after = 0, limit = 1000) => arr<CodeEvent>(await req('GET', `${B}/sessions/${id}/events?after=${after}&limit=${limit}`), 'events'),
  term: (id: string, after = 0) => req<{ text: string; next: number; reset: boolean; source: 'pty' | 'log' }>('GET', `${B}/sessions/${id}/term?after=${after}`),
  stop: (id: string) => req<{ ok: true }>('POST', `${B}/sessions/${id}/stop`),
  /** Continues an ended session. Free memory under the floor returns `needsConfirmation` and starts nothing. */
  resume: (id: string) => req<CodeSession | { needsConfirmation: true; freeMemoryPct: number }>('POST', `${B}/sessions/${id}/resume`, {}),
  /** Saves a file under the plugin's data dir and returns its absolute path, for any coding CLI to read. */
  attach: (name: string, dataBase64: string) => req<{ path: string; name: string; size: number }>('POST', `${B}/attachments`, { name, dataBase64 }),
  /** Owner text into the live session, or a viewport size. Does not stop or resume it. */
  input: (id: string, body: { text?: string; cols?: number; rows?: number }) => req<{ ok: true }>('POST', `${B}/sessions/${id}/steer`, body),
}
