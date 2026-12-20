import type { PluginModule } from '../registry'

// Pure data (no React). The Workflows page is WorkflowsPage.tsx (Settings > Labs); the question card renders from widgets.tsx.
const mod: PluginModule = { id: 'workflows', decisionWidgets: ['workflows.ask', 'workflows.mode'] } // the question card is a decision for the owner
export default mod
