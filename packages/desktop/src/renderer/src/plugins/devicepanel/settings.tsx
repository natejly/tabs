import type { SettingsBlock } from '../../pages/common'
import { DeviceSources } from './DeviceSources'

// Settings > Connections, after SSH environments: where devices run (other Macs, cloud simulators, device pools).
export const settingsPages: Record<string, SettingsBlock> = {
  devicesources: { page: 'connections', order: 6, more: true, Page: () => <DeviceSources /> },
}
