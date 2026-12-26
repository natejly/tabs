import type { SettingsBlock } from '../../pages/common'
import { LibraryBackupView } from './LibraryBackupView'

// Where the owner looks for it without Dev mode (built-in plugin cards are Dev mode only).
export const settingsPages: Record<string, SettingsBlock> = {
  librarybackup: { page: 'connections', order: 50, Page: () => <div className="set-anchor" data-setting="apps.library-backup"><LibraryBackupView /></div> },
}
