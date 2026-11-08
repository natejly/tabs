import type { FC } from 'react'
import { PhoneAccess } from '../../components/onboarding/PhoneAccess'
import type { IconName } from '../../components/icons'
import type { Save } from '../../pages/common'
import { rowShown } from '../../pages/settingRow'
import { DevicesPage } from './SettingsDevices'

export const settingsPages: Record<string, { label: string; icon: IconName; Page: FC<{ save: Save; devMode: boolean }> }> = {
  devices: { label: 'Devices', icon: 'computer', Page: ({ devMode }) => <>{rowShown('devices.phone-access', devMode) && <PhoneAccess kind="row" setting="devices.phone-access" />}<DevicesPage /></> },
}
