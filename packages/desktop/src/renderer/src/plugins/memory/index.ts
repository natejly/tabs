import type { PluginModule } from '../registry'

// Pure data (no React). Tool cards render before any plugin list is fetched, so the icons are declared here, not read from the server.
const memory: PluginModule = { id: 'memory', toolIcons: Object.fromEntries(['memory_note', 'memory_recall', 'memory_nap', 'memory_zoom', 'memory_forget'].map((t) => [t, 'brain'])) }
export default memory
