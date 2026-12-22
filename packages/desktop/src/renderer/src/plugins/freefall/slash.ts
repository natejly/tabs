import type { Command } from '../../lib/commands'
import { freefallApi } from './api'

/** `/freefall <task>`: hand a typed task to the screen agent on this Bot's computer. The run shows in the chat as a card with Stop. */
export const commands: Command[] = [
  {
    name: 'freefall', args: '<task>', description: "Do a task on this Bot's computer screen, step by step",
    async run(a, e) {
      const task = a.trim()
      if (!task) throw new Error('Usage: /freefall <what to do on the screen>')
      await freefallApi.start(e.agentId, task)
    },
  },
]
