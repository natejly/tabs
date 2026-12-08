import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the Grok status card renders from ./surfaces, on Settings > Models > Coding agents. Sign-in is `grok login` in Terminal, so there is no app page.
export const grokDesktop: DesktopPlugin = {
  id: 'grok-cli',
  settings: [{ id: 'status', title: 'Grok', place: 'coding-agents' }],
}

const mod: PluginModule = { id: 'grok-cli', desktop: grokDesktop, desktopOrder: 54 }
export default mod
