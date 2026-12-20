import type { UsageLimitsResponse } from '@boathouse/protocol'
import { windowTitle } from './planBars'

const NAMES = { claude: 'Claude', codex: 'Codex', cursor: 'Cursor', grok: 'Grok', http: 'Outside source' } as const
/** `/usage-limits`: each account's windows as one line ("Claude (me): 5-hour: 42% used, resets ..."), at most four accounts, no model turn. Windows with no number are left out. */
export function usageLimitsText(r: UsageLimitsResponse, remaining = false, now = Date.now()): string {
  const rows = r.accounts.map((a) => ({ a, ws: a.windows.filter((w) => typeof w.percent === 'number') })).filter((x) => x.ws.length > 0)
  if (!rows.length) return 'No usage limits to show yet. Sign in to Claude or Codex, or add a source in Usage > Limits.'
  const lines = rows.slice(0, 4).map(({ a, ws }) => `${NAMES[a.provider]}${a.account ? ` (${a.account})` : a.plan ? ` (${a.plan})` : ''}: ${ws.map((w) => windowTitle(w, now, remaining)).join('; ')}`)
  return rows.length > 4 ? [...lines, `and ${rows.length - 4} more in Usage > Limits`].join('\n') : lines.join('\n')
}
