import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

/** A Bot's own computer: the Computer, Autonomy, waiting-on-you and activity sections in the Bot's Details tab. */
export const botcomputerDesktop: DesktopPlugin = {
  id: 'botcomputer',
  screens: [{ id: 'computer', kind: 'panel', slot: 'bot-details' }],
}
const mod: PluginModule = { id: 'botcomputer', desktop: botcomputerDesktop, desktopOrder: 45 }
export default mod
