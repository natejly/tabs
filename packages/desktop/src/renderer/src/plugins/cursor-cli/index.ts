import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the Cursor status card renders from ./surfaces, on Settings > Models > Coding agents. Sign-in is `cursor-agent login` in Terminal, so there is no app page.
export const cursorDesktop: DesktopPlugin = {
  id: 'cursor-cli',
  settings: [{ id: 'status', title: 'Cursor', place: 'coding-agents' }],
}

const mod: PluginModule = { id: 'cursor-cli', desktop: cursorDesktop, desktopOrder: 53 }
export default mod
