import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

/** Simulator: a device panel beside a coding session, opened from the Bot's Details. Off until the plugin is enabled on a Bot. */
export const devicepanelDesktop: DesktopPlugin = {
  id: 'devicepanel',
  screens: [{ id: 'devicepanel', kind: 'panel', slot: 'bot-details' }, { id: 'devicefloat', kind: 'panel', slot: 'overlay' }],
}
const mod: PluginModule = { id: 'devicepanel', desktop: devicepanelDesktop, desktopOrder: 47 }
export default mod
