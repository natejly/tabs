import type { SettingsBlock } from '../../pages/common'
import { SshEnvironments } from './SshEnvironments'

// Settings > Connections, after Paired devices: computers added over SSH.
export const settingsPages: Record<string, SettingsBlock> = {
  ssh: { page: 'connections', order: 5, more: true, Page: () => <SshEnvironments /> },
}
