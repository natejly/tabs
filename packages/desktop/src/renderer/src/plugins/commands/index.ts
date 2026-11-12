import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. The settings section renders from ./surfaces.
/** Hold fn and say a fixed command. Matching runs in the main process; the renderer only holds the settings. */
export const commandsDesktop: DesktopPlugin = {
  id: 'commands',
  requires: ['voice'], // the section sits inside Voice and the fn hold is voice's
  settings: [{ id: 'commands', title: 'Instant commands', place: 'voice', order: 2 }],
}

const mod: PluginModule = { id: 'commands', desktop: commandsDesktop, desktopOrder: 40 }
export default mod
