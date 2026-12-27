import type { SettingsBlock } from '../../pages/common'
import { CloudSyncView } from './CloudSyncView'

export const settingsPages: Record<string, SettingsBlock> = {
  cloudsync: { page: 'connections', order: 51, Page: () => <CloudSyncView setting="apps.cloud" /> },
}
