import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). The group at the foot of the coding Sessions panel renders from ./surfaces.
export const cloudsyncDesktop: DesktopPlugin = {
  id: 'cloudsync',
  screens: [{ id: 'others', kind: 'panel', slot: 'sessions-foot' }],
}

const mod: PluginModule = { id: 'cloudsync', desktop: cloudsyncDesktop }
export default mod
