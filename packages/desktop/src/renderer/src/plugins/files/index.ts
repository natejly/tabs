import type { PluginModule } from '../registry'

// Pure data: visibility.ts reaches this, so no React here. The card lives in widgets.tsx.
// Files a Bot delivered or a tool wrote is a card in chat, not a tool line, so it shows with Dev mode off. computer.delivered is the old type, still in stored transcripts.
const files: PluginModule = { id: 'files', decisionWidgets: ['files.delivered', 'computer.delivered'] }
export default files
