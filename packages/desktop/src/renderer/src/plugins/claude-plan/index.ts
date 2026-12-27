import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React): the Claude plan card renders from ./surfaces, on Settings > Models, and a line under Main model there.
export const claudePlanDesktop: DesktopPlugin = {
  id: 'claude-plan',
  settings: [{ id: 'plan', title: 'Claude plan', place: 'models' }, { id: 'default', title: 'Claude default model', place: 'models-default' }],
}

const mod: PluginModule = { id: 'claude-plan', desktop: claudePlanDesktop, desktopOrder: 50 }
export default mod
