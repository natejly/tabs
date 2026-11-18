import type { PluginModule } from '../registry'

// Pure data. The pieces join the app through registries: palette.ts (⌘N commands), slash.ts (slash commands), settings.tsx (a Settings block).

const insight: PluginModule = { id: 'insight' }
export default insight
