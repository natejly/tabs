import type { SettingsBlock } from '../../pages/common'
import { ComputerSettings, UnusedStorage } from './SettingsComputer'

export const settingsPages: Record<string, SettingsBlock> = {
  computer: { page: 'advanced', order: 30, Page: () => <ComputerSettings /> },
  storage: { page: 'data', group: 'storage', Page: () => <UnusedStorage /> },
}
