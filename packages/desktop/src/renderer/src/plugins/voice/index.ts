import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the desktop contributions. The recording host renders from ./surfaces; the Voice page joins Settings from ./settings.
/** Dictation into the message boxes. */
export const voiceDesktop: DesktopPlugin = {
  id: 'voice',
  screens: [{ id: 'host', kind: 'panel', slot: 'shell' }],
  more: { id: 'voice', label: 'Voice', to: 'settings:voice' },
}

const mod: PluginModule = { id: 'voice', desktop: voiceDesktop, desktopOrder: 10 }
export default mod
