import type { PluginModule } from '../registry'

// Pure data: visibility.ts reaches this, so no React here. The card lives in widgets.tsx.
// The closing card is part of the chat (it says what is done and what needs the owner), so it shows with Dev mode off.
const handoff: PluginModule = { id: 'handoff', decisionWidgets: ['handoff.summary'] }
export default handoff
