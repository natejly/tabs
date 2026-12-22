import type { Command } from '../../lib/commands'
import { screenAgentApi } from './api'

/** `/screenagent <task>`: hand a typed task to the screen agent on this Bot's computer. The run shows in the chat as a card with Stop. */
export const commands: Command[] = [
  {
    name: 'screenagent', args: '<task>', description: "Do a task on this Bot's computer screen, step by step",
    async run(a, e) {
      const task = a.trim()
      if (!task) throw new Error('Usage: /screenagent <what to do on the screen>')
      await screenAgentApi.start(e.agentId, task)
    },
  },
]
