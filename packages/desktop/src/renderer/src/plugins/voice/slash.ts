import type { Command } from '../../lib/commands'
import { emit } from '../../lib/bus'

/** `/talk` starts a spoken call with this Bot, or ends the one that is open. */
export const commands: Command[] = [
  { name: 'talk', aliases: ['call'], description: 'Start or end a spoken conversation with this Bot', run: (_, e) => emit('talk:toggle', e.agentId) },
]
