import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Desktop-only: no server plugin row, so it mounts by default (enabledDesktopIds only subtracts disabledPlugins).
export const avatarDesktop: DesktopPlugin = {
  id: 'avatar',
  screens: [{ id: 'presence', kind: 'panel', slot: 'chat' }],
  settings: [{ id: 'presence', title: 'Avatar', place: 'appearance' }],
}

const mod: PluginModule = { id: 'avatar', desktop: avatarDesktop }
export default mod
