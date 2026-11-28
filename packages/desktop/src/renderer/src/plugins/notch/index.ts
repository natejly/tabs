import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. Panels and settings sections render from ./surfaces.
/** Menu-bar pill. */
export const notchDesktop: DesktopPlugin = {
  id: 'notch',
  screens: [{ id: 'host', kind: 'panel', slot: 'shell' }],
  settings: [{ id: 'notch', title: 'Notch', place: 'notch' }],
  more: { id: 'notch', label: 'Notch', to: 'settings:general' },
}

const mod: PluginModule = { id: 'notch', desktop: notchDesktop, desktopOrder: 30 }
export default mod
