import { PhoneAccess } from '../../components/onboarding/PhoneAccess'
import { Sec, type SettingsBlock } from '../../pages/common'
import { CaptureSection, DevicesPage } from './SettingsDevices'
import { Environments } from './Environments'
import { t } from '../../../../shared/i18n'

// Pairing and devices are Serving (environments under More); phone access and the capture token are Dev > Server & logs.
export const settingsPages: Record<string, SettingsBlock> = {
  devices: { page: 'backends', Page: () => <DevicesPage /> },
  environments: { page: 'backends', order: 4, more: true, Page: () => <Environments setting="health.environments" /> },
  deviceAccess: { page: 'advanced/server', order: 1, Page: () => <><Sec title={t('Phone access')}><PhoneAccess kind="row" setting="devices.phone-access" /></Sec><CaptureSection /></> },
}
