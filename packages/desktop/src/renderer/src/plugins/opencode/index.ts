import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the OpenCode rows render from ./surfaces, on Settings > Models.
export const opencodeDesktop: DesktopPlugin = {
  id: 'opencode',
  settings: [{ id: 'engine', title: 'OpenCode', place: 'models' }, { id: 'coding-engine', title: 'Coding engine', place: 'coding-agents' }],
}

const mod: PluginModule = { id: 'opencode', desktop: opencodeDesktop, desktopOrder: 50.5 }
export default mod
