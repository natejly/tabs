import type { Command } from '../../lib/commands'
import { openSetup } from './store'

/** `/debate [prompt]` opens the Debate dialog for this Bot, with the prompt prefilled. */
export const commands: Command[] = [
  { name: 'debate', args: '[prompt]', description: 'Ask two Bots or two models side by side', run: (a, e) => openSetup(e.agentId, a.trim()) },
]
