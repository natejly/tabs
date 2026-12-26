import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

/** A Bot's own computer: what waits on you shows in the Bot's Details tab; its settings, limits and activity sit in the Computer and logins fold there. */
export const botcomputerDesktop: DesktopPlugin = {
  id: 'botcomputer',
  screens: [{ id: 'waiting', kind: 'panel', slot: 'bot-details' }, { id: 'computer', kind: 'panel', slot: 'bot-setup' }],
}
const mod: PluginModule = { id: 'botcomputer', desktop: botcomputerDesktop, desktopOrder: 45 }
export default mod
