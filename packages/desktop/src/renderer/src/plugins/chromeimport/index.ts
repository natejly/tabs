import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. Panels and settings sections render from ./surfaces.
/** Chrome logins: its Computer-tab flow is mounted by the Bot's Computer tab; this adds the all-Bots Logins list to Settings. */
export const chromeimportDesktop: DesktopPlugin = {
  id: 'chromeimport',
  settings: [{ id: 'logins', title: 'Logins', place: 'logins' }],
}

const mod: PluginModule = { id: 'chromeimport', desktop: chromeimportDesktop, desktopOrder: 40 }
export default mod
