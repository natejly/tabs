import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Desktop-only like avatar: no server plugin row, so it mounts by default. The tray is fixed-position, so it has its own slot.
export const libraryDesktop: DesktopPlugin = {
  id: 'library',
  screens: [{ id: 'uploads', kind: 'panel', slot: 'overlay' }],
}

const mod: PluginModule = { id: 'library', desktop: libraryDesktop }
export default mod
