import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. Panels and settings sections render from ./surfaces.
/** Menu-bar pill. A different slot from the voice widget, so enabling it leaves that widget up. */
export const notchDesktop: DesktopPlugin = {
  id: 'notch',
  screens: [{ id: 'host', kind: 'panel', slot: 'shell' }],
  settings: [{ id: 'notch', title: 'Notch', place: 'notch' }],
  more: { id: 'notch', label: 'Notch', to: 'settings:appearance' },
}

const mod: PluginModule = { id: 'notch', desktop: notchDesktop, desktopOrder: 30 }
export default mod
