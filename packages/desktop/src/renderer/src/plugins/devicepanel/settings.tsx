import type { SettingsBlock } from '../../pages/common'
import { DeviceSources } from './DeviceSources'

// Settings > Serving > More, after SSH environments: where devices run (other Macs, cloud simulators, device pools).
export const settingsPages: Record<string, SettingsBlock> = {
  devicesources: { page: 'backends', order: 6, more: true, Page: () => <DeviceSources /> },
}
