import { PhoneAccess } from '../../components/onboarding/PhoneAccess'
import { Sec, type SettingsBlock } from '../../pages/common'
import { CaptureSection, DevicesPage } from './SettingsDevices'

// Pairing and devices are Connections; phone access and the capture token are Dev > Server.
export const settingsPages: Record<string, SettingsBlock> = {
  devices: { page: 'connections', Page: () => <DevicesPage /> },
  deviceAccess: { page: 'advanced/server', order: 1, Page: () => <><Sec title="Phone access"><PhoneAccess kind="row" setting="devices.phone-access" /></Sec><CaptureSection /></> },
}
