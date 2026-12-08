import type { GrokStatus } from '@boathouse/protocol'
import { req } from '../../api'

// grok-cli plugin routes (owner auth). Kept beside the feature instead of in api.ts.
export const grokApi = {
  status: (fresh = false) => req<GrokStatus>('GET', `/api/grok/status${fresh ? '?fresh=1' : ''}`),
}
