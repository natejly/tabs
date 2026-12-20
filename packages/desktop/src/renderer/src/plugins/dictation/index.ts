import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). The main process adds `ipc` / `shortcuts`; there is no screen and no server side.
/** Dictate anywhere: a global shortcut that dictates into the app in front. Off until the owner turns it on. */
export const dictationDesktop: DesktopPlugin = {
  id: 'dictation',
  requires: ['voice'], // the section sits on Settings > Voice
  settings: [{ id: 'dictation', title: 'Dictate anywhere', place: 'voice', order: 1 }],
}

const mod: PluginModule = { id: 'dictation', desktop: dictationDesktop, desktopOrder: 35 }
export default mod
