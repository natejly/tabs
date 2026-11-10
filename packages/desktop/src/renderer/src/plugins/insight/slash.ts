import type { Command } from '../../lib/commands'
import { insightApi } from './api'

/** `/wrong` marks the last finished reply in this chat (again to undo). */
export const commands: Command[] = [
  {
    name: 'wrong', description: 'Mark the last reply as wrong (again to undo)',
    async run(_, e) { e.notify((await insightApi.toggleMark(e.agentId)).marked ? 'Marked as wrong' : 'Mark removed') },
  },
]
