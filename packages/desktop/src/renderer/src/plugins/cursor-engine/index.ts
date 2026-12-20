import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the Cursor SDK status card renders from ./surfaces, on Settings > Models > Coding agents.
export const cursorSdkDesktop: DesktopPlugin = {
  id: 'cursor-engine',
  settings: [{ id: 'status', title: 'Cursor SDK', place: 'coding-agents' }],
}

const mod: PluginModule = { id: 'cursor-engine', desktop: cursorSdkDesktop, desktopOrder: 54 }
export default mod
