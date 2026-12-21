import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Desktop-only like library: no server plugin row, so it mounts by default.
// The rail foot is three fixed buttons (the `rail-nav` slot is retired). This host sits in `shell`, and Window > Waiting for You opens the list.
export const waitingDesktop: DesktopPlugin = {
  id: 'waiting',
  screens: [
    { id: 'host', kind: 'panel', slot: 'shell' },
  ],
}

const mod: PluginModule = { id: 'waiting', desktop: waitingDesktop }
export default mod
