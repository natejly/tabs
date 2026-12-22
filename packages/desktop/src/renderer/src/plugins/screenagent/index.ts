import type { PluginModule } from '../registry'

// Pure data: visibility.ts reaches this, so no React here. The card lives in widgets.tsx.
// The run card is how the owner follows and stops a run they started, so it shows with Dev mode off.
const screenagent: PluginModule = { id: 'screenagent', decisionWidgets: ['screenagent.run'], toolIcons: { screenagent_run: 'terminal' } }
export default screenagent
