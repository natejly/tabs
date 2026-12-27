import type { SettingsBlock } from '../../pages/common'
import { SecretProviders } from './SecretProviders'

// Settings > Safety > More: where secrets are kept, and the accounts they can be read from.
export const settingsPages: Record<string, SettingsBlock> = {
  providers: { page: 'safety', order: 40, more: true, Page: () => <SecretProviders /> },
}
