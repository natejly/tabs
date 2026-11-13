import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Workbench "/debate": the dialog (opened by the slash command in slash.ts), and a slim bar on top of each compare thread's pane (slot chat-head).
export const compareDesktop: DesktopPlugin = {
  id: 'compare',
  screens: [
    { id: 'host', kind: 'panel', slot: 'shell' },
    { id: 'bar', kind: 'panel', slot: 'chat-head' },
  ],
}

const mod: PluginModule = { id: 'compare', desktop: compareDesktop, desktopOrder: 60 }
export default mod
