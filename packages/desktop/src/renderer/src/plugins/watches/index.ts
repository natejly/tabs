import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

/** Watches: standing monitors that wake a Bot on a real change, listed and edited in the Bot's Details tab. */
export const watchesDesktop: DesktopPlugin = {
  id: 'watches',
  screens: [{ id: 'watches', kind: 'panel', slot: 'bot-details' }],
}
const mod: PluginModule = { id: 'watches', desktop: watchesDesktop, desktopOrder: 46 }
export default mod
