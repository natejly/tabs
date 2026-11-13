import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Desktop-only, like avatar: mounts unless the owner disabled it. The card renders in the top of a chat (slot `chat-top`).
export const steerplanDesktop: DesktopPlugin = {
  id: 'steerplan',
  screens: [{ id: 'card', kind: 'panel', slot: 'chat-top' }],
}

const mod: PluginModule = { id: 'steerplan', desktop: steerplanDesktop }
export default mod
