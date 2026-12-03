import type { CursorStatus } from '@boathouse/protocol'
import { req } from '../../api'

// cursor-cli plugin routes (owner auth). Kept beside the feature instead of in api.ts.
export const cursorApi = {
  status: (fresh = false) => req<CursorStatus>('GET', `/api/cursor/status${fresh ? '?fresh=1' : ''}`),
}
