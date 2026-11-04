import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Desktop-only: no server plugin row, so it mounts by default (enabledDesktopIds only subtracts disabledPlugins).
export const avatarDesktop: DesktopPlugin = {
  id: 'avatar',
  screens: [{ id: 'rail', kind: 'panel', slot: 'rail-avatar' }, { id: 'mini', kind: 'panel', slot: 'chat-status' }],
  settings: [{ id: 'presence', title: 'Avatar', place: 'appearance' }],
}

const mod: PluginModule = { id: 'avatar', desktop: avatarDesktop }
export default mod
