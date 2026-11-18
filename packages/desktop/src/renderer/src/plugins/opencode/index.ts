import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the OpenCode rows render from ./surfaces, on Settings > Models.
export const opencodeDesktop: DesktopPlugin = {
  id: 'opencode',
  settings: [{ id: 'engine', title: 'OpenCode', place: 'models' }],
}

const mod: PluginModule = { id: 'opencode', desktop: opencodeDesktop, desktopOrder: 51 }
export default mod
