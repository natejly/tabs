import type { Ctx } from './ctx.js'
// Core reaches into the notify plugin on purpose: a plugin hook for usage records does not exist yet.
import { push } from './plugins/notify/push.js'

const PROVIDERS: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', fireworks: 'Fireworks', local: 'Local', 'claude-cli': 'Claude plan' }
const FEATURES: Record<string, string> = { chat: 'Chat', routines: 'Routines', tasks: 'Tasks', heartbeat: 'Heartbeat', agents: 'Bot-to-Bot', 'claude-code': 'Claude Code', background: 'Background' }
const usd = (n: number) => `$${n.toFixed(2)}`

/** Every usage record may cross a 50/80/100 % threshold: audit it, post it to the inbox (id `budget:<key>:<day>`) and push it to the phone. */
export function wireBudgetAlerts(ctx: Ctx): void {
  const label = (key: string): string => {
    const [kind, id = ''] = key.split(':')
    return kind === 'total' ? 'All Bots' : kind === 'bot' ? `Bot ${ctx.agents.get(id)?.name ?? id}` : kind === 'provider' ? PROVIDERS[id] ?? id : FEATURES[id] ?? id
  }
  ctx.usage.onRecord = () => {
    for (const a of ctx.usage.alerts()) {
      ctx.audit.log('budget_alert', undefined, a)
      const { budget } = ctx.settings.get()
      const line = `${label(a.key)} spend at ${a.pct}% (${usd(a.spent)} of ${usd(a.cap)})${a.pct >= 100 ? (budget.hardStop ? ' — calls stopped until tomorrow' : ' — over the limit') : ''}`
      // pluginId 'core' is not a registered plugin: fine, only actionable items are reconciled against plugins.
      const id = `budget:${a.key}:${ctx.usage.today()}`
      ctx.inbox.retract(id) // publish keeps read/archived/createdAt; a higher threshold must resurface unread
      ctx.inbox.publish({ id, pluginId: 'core', agentId: '', kind: 'info', title: 'Budget alert', summary: line, href: 'usage', actionable: false })
      if (budget.ntfy) void push(ctx, 'owner', { title: 'Tabs budget', message: line, urgent: a.pct >= 100 }).catch(() => {})
    }
  }
}
