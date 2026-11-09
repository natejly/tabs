import type { SettingsBlock } from '../../pages/common'
import { ComputerSettings } from './SettingsComputer'

export const settingsPages: Record<string, SettingsBlock> = {
  computer: { page: 'advanced/computer', Page: () => <ComputerSettings /> },
}
