import type { SettingsBlock } from '../../pages/common'
import { SshEnvironments } from './SshEnvironments'

// Settings > Serving > More: computers added over SSH.
export const settingsPages: Record<string, SettingsBlock> = {
  ssh: { page: 'backends', order: 5, more: true, Page: () => <SshEnvironments /> },
}
