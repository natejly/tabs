import type { PluginModule } from '../registry'

// Pure data: visibility.ts reaches this, so no React here. The cards live in widgets.tsx.
// A delivered file is a card in chat (Open, Save as, Reveal), not a tool line, so it shows with Dev mode off.
const computer: PluginModule = { id: 'computer', decisionWidgets: ['computer.delivered'] }
export default computer
