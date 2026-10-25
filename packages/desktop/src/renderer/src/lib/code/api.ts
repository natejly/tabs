import type { CodeConfig, CodeEvent, CodeSession, CodeSummary } from '@boathouse/protocol'
import { getConnection, req } from '../../api'
import { bearerProtocol, wsUrl } from '../screen'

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
  /** Owner text into the live session, or a viewport size. Does not stop or resume it. */
  input: (id: string, body: { text?: string; cols?: number; rows?: number }) => req<{ ok: true }>('POST', `${B}/sessions/${id}/steer`, body),
}

export const cursorApi = {
  run: (id: string) => req<{ live: boolean; lines: string[] }>('GET', `/api/cursor/runs/${encodeURIComponent(id)}`),
  input: (id: string, body: { text?: string; cols?: number; rows?: number }) => req<{ ok: true }>('POST', `/api/cursor/runs/${encodeURIComponent(id)}/input`, body),
  term: (id: string, after = 0) => req<{ text: string; next: number; reset: boolean; source: 'pty' | 'log' }>('GET', `/api/cursor/runs/${encodeURIComponent(id)}/term?after=${after}`),
}

export const codexApi = {
  run: (id: string) => req<{ live: boolean; lines: string[] }>('GET', `/api/codex/runs/${encodeURIComponent(id)}`),
  input: (id: string, body: { text?: string; cols?: number; rows?: number }) => req<{ ok: true }>('POST', `/api/codex/runs/${encodeURIComponent(id)}/input`, body),
  term: (id: string, after = 0) => req<{ text: string; next: number; reset: boolean; source: 'pty' | 'log' }>('GET', `/api/codex/runs/${encodeURIComponent(id)}/term?after=${after}`),
  /** Installed and signed in. A method word at most ('ChatGPT', 'API key'), never CLI output. */
  status: () => req<{ installed: boolean; loggedIn: boolean; method?: string }>('GET', '/api/codex/status'),
}

export interface CodingTerminal { id: string; agentId: string; cli: string; title: string; startedAt: number; live: boolean; interactive: boolean }
/** Generic coding terminals (any CLI plugin registers them). Input and resize are owner-only and only work while the session is live. */
export const terminalsApi = {
  list: (agentId: string) => req<CodingTerminal[]>('GET', `/api/coding/terminals?agentId=${encodeURIComponent(agentId)}`),
  term: (id: string, after = 0) => req<{ text: string; next: number; reset: boolean; source: 'pty' | 'log' }>('GET', `/api/coding/terminals/${encodeURIComponent(id)}/term?after=${after}`),
  input: (id: string, data: string) => req<{ ok: true }>('POST', `/api/coding/terminals/${encodeURIComponent(id)}/input`, { data }),
  resize: (id: string, cols: number, rows: number) => req<{ ok: true }>('POST', `/api/coding/terminals/${encodeURIComponent(id)}/resize`, { cols, rows }),
  /** The live pty stream. Rejects if it cannot open; the caller then polls `term`. The token travels as a subprotocol, never in the URL. */
  socket: async (id: string): Promise<WebSocket> => {
    const c = await getConnection()
    const ws = new WebSocket(wsUrl(c.url, `/api/coding/terminals/${encodeURIComponent(id)}/ws`), [bearerProtocol(c.token)])
    await new Promise<void>((ok, no) => { ws.onopen = () => ok(); ws.onerror = () => no(new Error('ws')) })
    return ws
  },
}

/** "Claude Code · fix login bug" */
export const terminalLabel = (t: Pick<CodingTerminal, 'cli' | 'title'>): string => `${t.cli} · ${t.title}`
