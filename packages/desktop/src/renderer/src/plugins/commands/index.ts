import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. The settings section renders from ./surfaces.
/** Hold fn and say a fixed command. Matching runs in the main process; the renderer only holds the settings. */
export const commandsDesktop: DesktopPlugin = {
  id: 'commands',
  settings: [{ id: 'commands', title: 'Instant commands', place: 'voice' }],
}

const mod: PluginModule = { id: 'commands', desktop: commandsDesktop, desktopOrder: 40 }
export default mod
