import { taskTools } from '../../tools/task.js'
import type { PluginManifest } from '../types.js'

const agents: PluginManifest = {
  id: 'agents',
  childExcluded: true,
  name: 'Subagents',
  icon: 'users',
  version: '1.0.0',
  description: 'Hand jobs to background workers or other Bots',
  tools: taskTools,
  hot: ['task'],
  context(ctx, agent, has) {
    if (!has('task')) return
    const bots = ctx.agents.list().filter((a) => a.kind === 'bot' && a.id !== agent.id).slice(0, 20)
    if (!bots.length) return
    return `Other Bots you can hand jobs to with task {agent}:\n${bots.map((a) => `- ${a.name}: ${a.instructions.split('\n')[0].slice(0, 80)}`).join('\n')}`
  },
  outbound: [],
  defaultEnabled: true,
}
export default agents
