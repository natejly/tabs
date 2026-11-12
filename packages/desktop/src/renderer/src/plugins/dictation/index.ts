import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). The main process adds `ipc` / `shortcuts`; there is no screen and no server side.
/** Dictate anywhere: a global shortcut that dictates into the app in front. */
export const dictationDesktop: DesktopPlugin = {
  id: 'dictation',
  settings: [{ id: 'dictation', title: 'Dictate anywhere', place: 'voice', order: 1 }],
  more: { id: 'dictation', label: 'Dictate anywhere', to: 'settings:voice' },
}

const mod: PluginModule = { id: 'dictation', desktop: dictationDesktop, desktopOrder: 35 }
export default mod
