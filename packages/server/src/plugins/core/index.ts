import { conversationTools } from '../../tools/conversation.js'
import { outputTools } from '../../tools/output.js'
import { planTools } from '../../tools/plan.js'
import { skillTools } from '../../tools/skills.js'
import { suggestTools } from '../../tools/suggest.js'
import { CORE_GUIDE, guideText, migrateGuide } from './guide.js'
import type { PluginManifest } from '../types.js'

/** Always on: plan, long-output reader, skills, suggestions. */
const core: PluginManifest = {
  id: 'core',
  name: 'Core',
  icon: 'brain',
  version: '1.0.0',
  description: 'Plan, conversation search, skills and suggestions',
  tools: [...conversationTools, ...planTools, ...outputTools, ...skillTools, ...suggestTools],
  hot: ['todo_write', 'output_read', 'skill'],
  outbound: [],
  defaultEnabled: true,
  guide: CORE_GUIDE,
  migrate: migrateGuide,
  routes: (app) => void app.get('/api/guide', (c) => c.json({ id: 'guide', title: 'Boathouse guide', format: 'markdown', content: guideText(), createdAt: 0, updatedAt: 0 })),
}
export default core
