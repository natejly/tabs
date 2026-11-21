import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. Panels and settings sections render from ./surfaces.
/** Live voice. The main process adds `ipc` / `shortcuts` / `windows` before enabling. */
export const voiceDesktop: DesktopPlugin = {
  id: 'voice',
  screens: [
    { id: 'host', kind: 'panel', slot: 'shell' },
    { id: 'widget', kind: 'panel', slot: 'chat' },
  ],
  settings: [
    { id: 'voice', title: 'Voice', place: 'voice' },
    { id: 'permissions', title: 'Permissions this Mac needs', place: 'voice-permissions' },
    { id: 'more', title: 'Voice (more)', place: 'voice-more' },
    { id: 'engines', title: 'Voice engines', place: 'voice-advanced' },
  ],
  more: { id: 'voice', label: 'Voice', to: 'settings:voice' },
}

const mod: PluginModule = { id: 'voice', desktop: voiceDesktop, desktopOrder: 10 }
export default mod
