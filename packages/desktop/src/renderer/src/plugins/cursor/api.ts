import { req } from '../../api'

export const cursorApi = {
  run: (id: string) => req<{ live: boolean; lines: string[] }>('GET', `/api/cursor/runs/${encodeURIComponent(id)}`),
  input: (id: string, body: { text?: string; cols?: number; rows?: number }) => req<{ ok: true }>('POST', `/api/cursor/runs/${encodeURIComponent(id)}/input`, body),
  term: (id: string, after = 0) => req<{ text: string; next: number; reset: boolean; source: 'pty' | 'log' }>('GET', `/api/cursor/runs/${encodeURIComponent(id)}/term?after=${after}`),
}
