import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

/** Tabs an agent opens (server plugins/showtab): one headless listener. */
export const showtabDesktop: DesktopPlugin = { id: 'showtab', screens: [{ id: 'host', kind: 'panel', slot: 'shell' }] }
const mod: PluginModule = { id: 'showtab', desktop: showtabDesktop, desktopOrder: 48 }
export default mod
