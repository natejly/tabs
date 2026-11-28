import type { SettingsBlock } from '../../pages/common'
import { ComputerSettings } from './SettingsComputer'

export const settingsPages: Record<string, SettingsBlock> = {
  computer: { page: 'advanced/engines', order: 1, Page: () => <ComputerSettings /> },
}
