import { getConnection, req } from '../../api'
import { bearerProtocol, wsUrl } from '../computer/screen'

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
    // A socket that never opens (a black-holed connect, a close with no error) must not leave the terminal blank: after 5 s the caller polls instead.
    await new Promise<void>((ok, no) => {
      const t = setTimeout(() => { ws.close(); no(new Error('ws timeout')) }, 5000)
      ws.onopen = () => { clearTimeout(t); ok() }
      ws.onerror = ws.onclose = () => { clearTimeout(t); no(new Error('ws')) }
    })
    ws.onerror = ws.onclose = null
    return ws
  },
}

/** "Claude Code · fix login bug" */
export const terminalLabel = (t: Pick<CodingTerminal, 'cli' | 'title'>): string => `${t.cli} · ${t.title}`
