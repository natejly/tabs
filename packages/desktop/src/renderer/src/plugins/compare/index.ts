import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Workbench "Send to two": a composer button, and the side-by-side view laid over the chat.
export const compareDesktop: DesktopPlugin = {
  id: 'compare',
  screens: [
    { id: 'button', kind: 'panel', slot: 'composer-meta' },
    { id: 'host', kind: 'panel', slot: 'shell' },
  ],
}

const mod: PluginModule = { id: 'compare', desktop: compareDesktop, desktopOrder: 60 }
export default mod
