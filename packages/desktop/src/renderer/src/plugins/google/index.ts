import type { PluginModule } from '../registry'

// Pure data: visibility.ts (and server typecheck) reach this, so no React here. Rows live in rows.tsx.
const google: PluginModule = { id: 'google', decisionWidgets: ['google.draft', 'google.event'] }
export default google
