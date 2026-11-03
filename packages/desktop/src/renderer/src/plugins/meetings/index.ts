import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. Panels and settings sections render from ./surfaces.
/** Meeting notes. Settings stay on the Meetings app page. The main process adds `ipc` / `shortcuts` / `windows`. */
export const meetingsDesktop: DesktopPlugin = {
  id: 'meetings',
  screens: [
    { id: 'host', kind: 'panel', slot: 'shell' },
    { id: 'overlay', kind: 'route', slot: 'overlay' },
  ],
  more: { id: 'meetings', label: 'Meetings' },
}

const mod: PluginModule = { id: 'meetings', desktop: meetingsDesktop, desktopOrder: 20 }
export default mod
