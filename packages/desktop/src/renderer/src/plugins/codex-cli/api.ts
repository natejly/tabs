import type { CodeSession, CodexLogin, CodexStatus } from '@tabs/protocol'
import { req } from '../../api'

// codex-cli plugin routes (owner auth). Kept beside the feature instead of in api.ts.
export const codexApi = {
  status: (fresh = false) => req<CodexStatus>('GET', `/api/codex/status${fresh ? '?fresh=1' : ''}`),
  login: () => req<CodexLogin>('GET', '/api/codex/login'),
  startLogin: () => req<CodexLogin>('POST', '/api/codex/login'),
  cancelLogin: () => req<CodexLogin>('POST', '/api/codex/login/cancel'),
  /** Sessions share Claude Code's store; the Codex ones carry engine "codex". */
  sessions: async () => (await req<CodeSession[]>('GET', '/api/claude-code/sessions?light=1')).filter((s) => s.engine === 'codex'),
}
