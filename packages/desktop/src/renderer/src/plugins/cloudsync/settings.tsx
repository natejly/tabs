import type { SettingsBlock } from '../../pages/common'
import { CloudSyncView } from './CloudSyncView'

// Settings > Backup & storage, after the backups it copies.
export const settingsPages: Record<string, SettingsBlock> = {
  cloudsync: { page: 'data', order: 30, Page: () => <CloudSyncView setting="apps.cloud" /> },
}
