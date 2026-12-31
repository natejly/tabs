import type { PluginModule } from '../registry'

// Pure data: visibility.ts reaches this, so no React here. The card lives in widgets.tsx.
const chatprefs: PluginModule = { id: 'chatprefs', decisionWidgets: ['chatprefs.controls'] }
export default chatprefs
