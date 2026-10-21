import { taskTools } from '../../tools/task.js'
import type { PluginManifest } from '../types.js'

const agents: PluginManifest = {
  id: 'agents',
  name: 'Subagents',
  icon: 'users',
  version: '1.0.0',
  description: 'Hand jobs to background workers or other Bots',
  tools: taskTools,
  hot: ['task'],
  outbound: [],
  defaultEnabled: true,
}
export default agents
