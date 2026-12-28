import type { SettingsBlock } from '../../pages/common'
import { LibraryBackupView } from './LibraryBackupView'

// Where the owner looks for it without Dev mode (built-in plugin cards are Dev mode only).
export const settingsPages: Record<string, SettingsBlock> = {
  librarybackup: { page: 'data', order: 20, Page: () => <LibraryBackupView setting="apps.library-backup" /> },
}
