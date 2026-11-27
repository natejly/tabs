import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. Panels and settings sections render from ./surfaces.
/** Chrome logins: its Computer-tab flow is mounted by the Bot's Computer tab; this adds the Browser section (import, saved passwords, what Bots hold) to Settings. */
export const chromeimportDesktop: DesktopPlugin = {
  id: 'chromeimport',
  settings: [{ id: 'browser', title: 'Browser', place: 'browser' }],
  screens: [{ id: 'logins', kind: 'panel', slot: 'bot-details' }],
}

const mod: PluginModule = { id: 'chromeimport', desktop: chromeimportDesktop, desktopOrder: 40 }
export default mod
