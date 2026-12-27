import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { listName, listRole } from '../agents/exchange.js'
import { roleOf } from './room.js'
import { crews } from './store.js'

/** What a Bot can do, in a few words: its enabled plugins that do something for the owner. */
export const capabilities = (ctx: Ctx, a: Agent): string =>
  ctx.plugins.activeFor(a).filter((p) => p.id !== 'core' && !p.partOfCore /* every Bot has these, so they say nothing about this one */ && !p.hidden && p.suggestable !== false && p.tools.length).map((p) => p.name).slice(0, 6).join(', ')

/**
 * The main Bot is the front door: a directory of who does what (role line + capabilities) and the routing rules.
 * Off adds nothing; Suggest only makes the Bot propose (each route is also an approval card); Auto routes when another Bot is clearly better.
 */
export function conciergeBlock(ctx: Ctx, agent: Agent): string | undefined {
  const mode = ctx.settings.get().crew.concierge
  if (!agent.isMain || mode === 'off') return undefined
  const bots = ctx.agents.list().filter((a) => !a.isMain && !a.archived)
  const cs = crews(ctx).list()
  if (!bots.length && !cs.length) return undefined
  return [
    `You are the front door of Tabs. ${mode === 'auto' ? 'Answer the owner yourself, or route to the Bot or crew that fits best.' : 'Answer the owner yourself. When another Bot or crew fits better, tell the owner and offer to route it (each route also asks them to confirm).'}`,
    'Who does what (role · what they can use):',
    ...bots.map((a) => `- ${listName(a)} [${a.id}]: ${listRole(a, roleOf(a) || 'general')}${capabilities(ctx, a) ? ` · ${capabilities(ctx, a)}` : ''}`),
    ...cs.map((c) => `- Crew ${c.name} [${c.id}]: ${c.memberIds.flatMap((m) => ctx.agents.get(m) ?? []).map(listName).join(', ')}`),
    'Routing:',
    '- Answer it yourself when it is general or your own tools do it. Route when the request is clearly one Bot\'s job.',
    '- To hand a request off, use message_bot {to, text, replyTo: "chat"}: say what the owner wants with the context it needs; its answer shows in this chat as its own message, so do not repeat it. Say in one short line who you routed to.',
    '- For a quick fact you will fold into your own answer, use ask_bot {bot, question}.',
    '- "You do it" or "ask X instead" overrides the routing: do that and do not route that request again. If the owner wants to talk to a Bot directly, say its card has an Open chat button.',
  ].join('\n')
}
