import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. Panels and settings sections render from ./surfaces.
/** Coding sessions. The main process adds `ipc` and does not stop sessions when this turns off. */
export const codingDesktop: DesktopPlugin = {
  id: 'coding',
  screens: [{ id: 'host', kind: 'panel', slot: 'shell' }],
  settings: [], // sessions always open in Terminal; no setting
  more: { id: 'coding', label: 'Coding', to: 'settings:connections' },
}

const mod: PluginModule = { id: 'coding', desktop: codingDesktop, desktopOrder: 50 }
export default mod
