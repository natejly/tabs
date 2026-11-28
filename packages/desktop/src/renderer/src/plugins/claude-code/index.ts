import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the engine accounts card renders from ./surfaces, on Settings > Models. The app page is ./app.tsx (Connections > Apps).
export const claudeCodeDesktop: DesktopPlugin = {
  id: 'claude-code',
  screens: [{ id: 'autoOpen', kind: 'panel', slot: 'shell' }], // headless: opens a Bot-started session's tab
  settings: [{ id: 'accounts', title: 'Engine accounts', place: 'coding-agents' }],
}

const mod: PluginModule = { id: 'claude-code', desktop: claudeCodeDesktop, desktopOrder: 51 }
export default mod
