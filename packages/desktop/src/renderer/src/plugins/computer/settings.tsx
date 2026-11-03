import type { FC } from 'react'
import type { IconName } from '../../components/icons'
import type { Save } from '../../pages/common'
import { ComputerSettings } from './SettingsComputer'

export const settingsPages: Record<string, { label: string; icon: IconName; Page: FC<{ save: Save; devMode: boolean }> }> = {
  computer: { label: 'Computer', icon: 'terminal', Page: () => <ComputerSettings /> },
}
