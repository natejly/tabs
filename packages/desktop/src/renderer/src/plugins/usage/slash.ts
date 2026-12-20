import { api } from '../../api'
import type { Command } from '../../lib/commands'
import { usageLimitsText } from '../../lib/usageLimitsText'

/** `/usage-limits` (T3): the pooled plan limits as a note, without running the Bot. */
export const commands: Command[] = [
  {
    name: 'usage-limits', aliases: ['limits'], description: 'Show your plan usage limits without running the Bot',
    async run(_, e) { const [r, s] = await Promise.all([api.usageLimits(), api.settings().catch(() => undefined)]); e.notify(usageLimitsText(r, s?.usageShows === 'remaining')) },
  },
]
