import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

/** Issues: a page in the Stage (sidebar footer, ⌘K, or a Bot's Details). Off until the plugin is enabled on a Bot. */
export const issuesDesktop: DesktopPlugin = {
  id: 'issues',
  screens: [{ id: 'issues', kind: 'panel', slot: 'bot-details' }],
}
const mod: PluginModule = { id: 'issues', desktop: issuesDesktop, desktopOrder: 49 }
export default mod
