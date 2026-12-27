import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Desktop-only, like waiting: mounts unless the owner disabled it. A Bot chat's "Waiting on ..." row, directly above its message box (slot `chat-dock`; the plan dock, alphabetically first, stays above it).
export const workersDesktop: DesktopPlugin = {
  id: 'workers',
  screens: [{ id: 'row', kind: 'panel', slot: 'chat-dock' }],
}

const mod: PluginModule = { id: 'workers', desktop: workersDesktop }
export default mod
