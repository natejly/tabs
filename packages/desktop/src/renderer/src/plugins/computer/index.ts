import type { PluginModule } from '../registry'

// Pure data: visibility.ts reaches this, so no React here. The cards live in widgets.tsx.
// The delivered-files card moved to the files plugin (plugins/files); computer.delivered is its old type.
const computer: PluginModule = { id: 'computer' }
export default computer
