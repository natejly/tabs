import type { SettingsBlock } from '../../pages/common'
import { AppViewBlock } from '../../components/apps/AppViewBlock'

// Settings > Safety, the Secrets section. The height is room for the empty state while it loads, so what is below does not jump.
export const settingsPages: Record<string, SettingsBlock> = {
  vault: { page: 'safety', order: 30, Page: () => <AppViewBlock id="vault" height={122} /> },
}
