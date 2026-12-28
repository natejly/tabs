import type { SettingsBlock } from '../../pages/common'
import { CapturesRow } from './BrowserSettings'

// The Browser page itself is this plugin's surface (index.ts, place "browser"); how long its captures stay is with the other "keep for" rows.
export const settingsPages: Record<string, SettingsBlock> = {
  captures: { page: 'data', group: 'kept', order: 10, Page: () => <CapturesRow /> },
}
