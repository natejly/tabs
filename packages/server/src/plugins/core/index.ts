import { conversationTools } from '../../tools/conversation.js'
import { memoryTools } from '../../tools/memory.js'
import { outputTools } from '../../tools/output.js'
import { planTools } from '../../tools/plan.js'
import { skillTools } from '../../tools/skills.js'
import { suggestTools } from '../../tools/suggest.js'
import type { PluginManifest } from '../types.js'

/** Always on: memory, plan, long-output reader, skills, suggestions. */
const core: PluginManifest = {
  id: 'core',
  name: 'Core',
  icon: 'brain',
  version: '1.0.0',
  description: 'Memory, plan, skills and suggestions',
  tools: [...memoryTools, ...conversationTools, ...planTools, ...outputTools, ...skillTools, ...suggestTools],
  hot: ['memory_save', 'memory_search', 'todo_write', 'output_read', 'skill'],
  outbound: [],
  defaultEnabled: true,
}
export default core
