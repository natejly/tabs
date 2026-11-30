import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Desktop-only, like avatar: mounts unless the owner disabled it. The plan dock renders just above the composer (slot `chat-dock`, in the composer wrap).
export const steerplanDesktop: DesktopPlugin = {
  id: 'steerplan',
  screens: [{ id: 'card', kind: 'panel', slot: 'chat-dock' }],
}

const mod: PluginModule = { id: 'steerplan', desktop: steerplanDesktop }
export default mod
