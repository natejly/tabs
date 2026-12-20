import { PhoneAccess } from '../../components/onboarding/PhoneAccess'
import { Sec, type SettingsBlock } from '../../pages/common'
import { CaptureSection, DevicesPage, PairWithHome } from './SettingsDevices'
import { t } from '../../../../shared/i18n'

// Pairing and devices are Connections; connecting to another Boathouse is Advanced; phone access and the capture token are Dev > Server & logs.
export const settingsPages: Record<string, SettingsBlock> = {
  devices: { page: 'connections', Page: () => <DevicesPage /> },
  pairHome: { page: 'advanced', order: 2, Page: () => <PairWithHome /> },
  deviceAccess: { page: 'advanced/server', order: 1, Page: () => <><Sec title={t('Phone access')}><PhoneAccess kind="row" setting="devices.phone-access" /></Sec><CaptureSection /></> },
}
