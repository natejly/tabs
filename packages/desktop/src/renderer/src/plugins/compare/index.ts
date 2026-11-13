import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Workbench "Send to two": a composer button, the ask-two dialog, and a slim bar on top of each compare thread's pane.
export const compareDesktop: DesktopPlugin = {
  id: 'compare',
  screens: [
    { id: 'button', kind: 'panel', slot: 'composer-meta' },
    { id: 'host', kind: 'panel', slot: 'shell' },
    { id: 'bar', kind: 'panel', slot: 'chat-top' },
  ],
}

const mod: PluginModule = { id: 'compare', desktop: compareDesktop, desktopOrder: 60 }
export default mod
