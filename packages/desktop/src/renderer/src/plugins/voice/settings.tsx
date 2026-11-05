import type { FC } from 'react'
import type { IconName } from '../../components/icons'
import type { Save } from '../../pages/common'
import { VoicePage } from './VoicePage'

export const settingsPages: Record<string, { label: string; icon: IconName; Page: FC<{ save: Save; devMode: boolean }> }> = {
  voice: { label: 'Voice', icon: 'mic', Page: ({ devMode }) => <VoicePage devMode={devMode} /> },
}
