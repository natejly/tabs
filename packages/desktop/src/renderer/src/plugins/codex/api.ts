import { req } from '../../api'

export const codexApi = {
  run: (id: string) => req<{ live: boolean; lines: string[] }>('GET', `/api/codex/runs/${encodeURIComponent(id)}`),
  input: (id: string, body: { text?: string; cols?: number; rows?: number }) => req<{ ok: true }>('POST', `/api/codex/runs/${encodeURIComponent(id)}/input`, body),
  term: (id: string, after = 0) => req<{ text: string; next: number; reset: boolean; source: 'pty' | 'log' }>('GET', `/api/codex/runs/${encodeURIComponent(id)}/term?after=${after}`),
  /** Installed and signed in. A method word at most ('ChatGPT', 'API key'), never CLI output. */
  status: () => req<{ installed: boolean; loggedIn: boolean; method?: string }>('GET', '/api/codex/status'),
}
