import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React). The Mission view is the plugin's app page (app.tsx); the card renders from widgets.tsx.
export const missionsDesktop: DesktopPlugin = {
  id: 'missions',
  more: { id: 'missions', label: 'Missions' },
}
const mod: PluginModule = { id: 'missions', desktop: missionsDesktop, desktopOrder: 25, decisionWidgets: ['missions.need'] } // the need card is a question for the owner
export default mod
