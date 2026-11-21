import { PhoneAccess } from '../../components/onboarding/PhoneAccess'
import type { SettingsBlock } from '../../pages/common'
import { rowShown } from '../../pages/settingRow'
import { DevicesPage } from './SettingsDevices'

export const settingsPages: Record<string, SettingsBlock> = {
  devices: { page: 'connections', Page: ({ devMode }) => <>{rowShown('devices.phone-access', devMode) && <PhoneAccess kind="row" setting="devices.phone-access" />}<DevicesPage /></> },
}
