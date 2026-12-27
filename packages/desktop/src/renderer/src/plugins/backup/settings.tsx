import type { SettingsBlock } from '../../pages/common'
import { AppViewBlock } from '../../components/apps/AppViewBlock'

// Settings > Backup & storage. The height is room for the off state while it loads, so what is below does not jump.
export const settingsPages: Record<string, SettingsBlock> = {
  backup: { page: 'data', order: 10, Page: () => <AppViewBlock id="backup" height={94} /> },
}
