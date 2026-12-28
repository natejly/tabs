import type { CodeSession, CursorSdkLogin, CursorSdkStatus } from '@tabs/protocol'
import { req } from '../../api'

// cursor-engine plugin routes (owner auth). Kept beside the feature instead of in api.ts.
export const cursorApi = {
  status: (fresh = false) => req<CursorSdkStatus>('GET', `/api/cursor-sdk/status${fresh ? '?fresh=1' : ''}`),
  login: () => req<CursorSdkLogin>('GET', '/api/cursor-sdk/login'),
  startLogin: () => req<CursorSdkLogin>('POST', '/api/cursor-sdk/login'),
  cancelLogin: () => req<CursorSdkLogin>('POST', '/api/cursor-sdk/login/cancel'),
  logout: () => req<CursorSdkLogin>('POST', '/api/cursor-sdk/logout'),
  /** Sessions share Claude Code's store; the Cursor ones carry engine "cursor". */
  sessions: async () => (await req<CodeSession[]>('GET', '/api/claude-code/sessions?light=1')).filter((s) => s.engine === 'cursor'),
}
