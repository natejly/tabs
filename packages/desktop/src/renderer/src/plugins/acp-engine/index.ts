import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the "Other agents" card renders from ./surfaces, on Settings > Models.
export const acpDesktop: DesktopPlugin = {
  id: 'acp-engine',
  settings: [{ id: 'agents', title: 'Other agents', place: 'coding-agents' }],
}

const mod: PluginModule = { id: 'acp-engine', desktop: acpDesktop, desktopOrder: 53 }
export default mod
