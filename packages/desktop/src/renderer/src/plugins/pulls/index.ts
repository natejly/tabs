import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

/** Pull requests: a page in the Stage opened from a Bot's Details. Off until the plugin is enabled on a Bot. */
export const pullsDesktop: DesktopPlugin = {
  id: 'pulls',
  screens: [{ id: 'pulls', kind: 'panel', slot: 'bot-details' }],
}
const mod: PluginModule = { id: 'pulls', desktop: pullsDesktop, desktopOrder: 48 }
export default mod
