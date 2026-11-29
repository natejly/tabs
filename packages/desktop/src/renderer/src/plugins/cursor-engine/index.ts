import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the Cursor status card renders from ./surfaces, on Settings > Models. The app page is ./app.tsx (Connections > Apps).
export const cursorDesktop: DesktopPlugin = {
  id: 'cursor-engine',
  settings: [{ id: 'status', title: 'Cursor', place: 'coding-agents' }],
}

const mod: PluginModule = { id: 'cursor-engine', desktop: cursorDesktop, desktopOrder: 53 }
export default mod
