import type { CodeSession, CursorLogin, CursorStatus } from '@boathouse/protocol'
import { req } from '../../api'

// cursor-engine plugin routes (owner auth). Kept beside the feature instead of in api.ts.
export const cursorApi = {
  status: (fresh = false) => req<CursorStatus>('GET', `/api/cursor/status${fresh ? '?fresh=1' : ''}`),
  login: () => req<CursorLogin>('GET', '/api/cursor/login'),
  startLogin: () => req<CursorLogin>('POST', '/api/cursor/login'),
  cancelLogin: () => req<CursorLogin>('POST', '/api/cursor/login/cancel'),
  logout: () => req<CursorLogin>('POST', '/api/cursor/logout'),
  /** Sessions share Claude Code's store; the Cursor ones carry engine "cursor". */
  sessions: async () => (await req<CodeSession[]>('GET', '/api/claude-code/sessions')).filter((s) => s.engine === 'cursor'),
}
