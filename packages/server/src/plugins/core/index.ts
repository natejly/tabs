import { conversationTools } from '../../tools/conversation.js'
import { outputTools } from '../../tools/output.js'
import { planTools } from '../../tools/plan.js'
import { skillTools } from '../../tools/skills.js'
import { suggestTools } from '../../tools/suggest.js'
import { CORE_GUIDE, guideText, migrateGuide } from './guide.js'
import type { PluginManifest } from '../types.js'
import { askOwner, coreWidgets, widgetRoutes } from './widgets.js'

/** Always on: plan, long-output reader, skills, suggestions. */
const core: PluginManifest = {
  id: 'core',
  name: 'Core',
  icon: 'brain',
  version: '1.0.0',
  description: 'Plan, conversation search, skills and suggestions',
  tools: [...conversationTools, ...planTools, ...outputTools, ...skillTools, ...suggestTools, askOwner],
  hot: ['todo_write', 'output_read', 'skill', 'ask_owner'],
  outbound: [],
  defaultEnabled: true,
  guide: CORE_GUIDE,
  migrate: migrateGuide,
  routes: (app, ctx) => {
    widgetRoutes(app, ctx)
    app.get('/api/guide', (c) => c.json({ id: 'guide', title: 'Boathouse guide', format: 'markdown', content: guideText(), createdAt: 0, updatedAt: 0 }))
  },
  widgets: coreWidgets,
}
export default core
