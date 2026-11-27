import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the Codex status card renders from ./surfaces, on Settings > Models. The app page is ./app.tsx (Connections > Apps).
export const codexDesktop: DesktopPlugin = {
  id: 'codex-cli',
  settings: [{ id: 'status', title: 'Codex', place: 'coding-agents' }],
}

const mod: PluginModule = { id: 'codex-cli', desktop: codexDesktop, desktopOrder: 52 }
export default mod
