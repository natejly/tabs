import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the default-engine row and the engine accounts card render from ./surfaces, on Settings > Models. The app page is ./app.tsx (Connections > Apps).
export const claudeCodeDesktop: DesktopPlugin = {
  id: 'claude-code',
  screens: [{ id: 'autoOpen', kind: 'panel', slot: 'shell' }, { id: 'sessionKeys', kind: 'panel', slot: 'shell' }], // headless: opens a Bot-started session's tab; the session chords and the Link pull request dialog
  settings: [{ id: 'coding-engine', title: 'Coding engine', place: 'coding-agents' }, { id: 'accounts', title: 'Coding accounts', place: 'coding-accounts' }, { id: 'peers', title: 'Linked servers', place: 'coding-linked' }],
}

const mod: PluginModule = { id: 'claude-code', desktop: claudeCodeDesktop, desktopOrder: 51 }
export default mod
