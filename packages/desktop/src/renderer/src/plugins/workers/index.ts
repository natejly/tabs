import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Desktop-only, like waiting: mounts unless the owner disabled it. A Bot chat's "Waiting on ..." row, directly above its message box (slot `chat-dock`; the plan dock, alphabetically first, stays above it), or at the foot of a read-only one (`chat-foot`).
export const workersDesktop: DesktopPlugin = {
  id: 'workers',
  screens: [{ id: 'row', kind: 'panel', slot: 'chat-dock' }, { id: 'foot', kind: 'panel', slot: 'chat-foot' }],
}

const mod: PluginModule = { id: 'workers', desktop: workersDesktop }
export default mod
