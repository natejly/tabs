import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). Desktop-only like library: no server plugin row, so it mounts by default.
// `rail-nav` is the generic slot at the foot of the rail; `shell` hosts the headless toast watcher.
export const waitingDesktop: DesktopPlugin = {
  id: 'waiting',
  screens: [
    { id: 'bell', kind: 'panel', slot: 'rail-nav' },
    { id: 'toasts', kind: 'panel', slot: 'shell' },
  ],
}

const mod: PluginModule = { id: 'waiting', desktop: waitingDesktop }
export default mod
