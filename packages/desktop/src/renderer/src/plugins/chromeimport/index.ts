import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. Panels and settings sections render from ./surfaces.
/** Chrome logins: its Computer-tab flow is mounted by the Bot's Computer tab; this adds the Browser section (import, saved passwords, what Bots hold) to Settings. */
export const chromeimportDesktop: DesktopPlugin = {
  id: 'chromeimport',
  screens: [{ id: 'this-page', kind: 'panel', slot: 'composer-actions' }],
  settings: [{ id: 'browser', title: 'Browser', place: 'browser' }],
}

const mod: PluginModule = { id: 'chromeimport', desktop: chromeimportDesktop, desktopOrder: 40 }
export default mod
