import type { FC } from 'react'
import type { IconName } from '../../components/icons'
import type { Save } from '../../pages/common'
import { MemoryPage } from './SettingsMemory'

export const settingsPages: Record<string, { label: string; icon: IconName; Page: FC<{ save: Save; devMode: boolean }> }> = {
  memory: { label: 'Memory', icon: 'brain', Page: () => <MemoryPage /> },
}
