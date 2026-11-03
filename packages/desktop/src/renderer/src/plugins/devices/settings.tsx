import type { FC } from 'react'
import { PhoneAccess } from '../../components/onboarding/PhoneAccess'
import type { IconName } from '../../components/icons'
import type { Save } from '../../pages/common'
import { DevicesPage } from './SettingsDevices'

export const settingsPages: Record<string, { label: string; icon: IconName; Page: FC<{ save: Save; devMode: boolean }> }> = {
  devices: { label: 'Devices', icon: 'computer', Page: ({ devMode }) => <>{devMode && <PhoneAccess kind="row" />}<DevicesPage /></> },
}
