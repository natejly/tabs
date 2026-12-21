import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { visibleTo } from './control.js'
import { vcsOf } from './repos.js'
import { config, repoOf, type Rec } from './store.js'

/** Coding follows the Bot: the seven coding tools reach a Bot only through its plugin list (registry idsFor). These helpers decide the two things the list cannot: a Bot that takes part in a live session, and `code_pr` with no git session. Sync and cheap (store reads only). */

export const PLUGIN_ID = 'claude-code'

/** Has the Bot turned Claude Code on (its own stored list)? */
export const codingOn = (ctx: Ctx, agent: Agent): boolean => ctx.plugins.idsFor(agent).includes(PLUGIN_ID)

/** A session that still needs someone: live, queued, or waiting on the owner or ready for review. Done, stopped, failed and discarded ones do not count. */
const unsettled = (s: Rec): boolean => !s.discardedAt && (s.live || s.state === 'queued' || s.phase === 'needs_you' || s.phase === 'ready')

/** Does the Bot take part in a session that is still open? Then it may read and steer it, even with coding off in its list. */
export const sessionHosted = (ctx: Ctx, agent: Agent): boolean => visibleTo(ctx, agent.id).some(unsettled)

/** Does the Bot see a non-discarded, non-scratch session whose repo is under git? `code_pr` needs one. */
export const gitBacked = (ctx: Ctx, agent: Agent): boolean => visibleTo(ctx, agent.id).some((s) => !s.discardedAt && !s.scratch && !!repoOf(ctx, s.repoId) && vcsOf(repoOf(ctx, s.repoId)) === 'git')

/** The Bot for one turn: with `claude-code` added when it takes part in an open session. Same object otherwise; nothing stored changes. */
export function withCoding(ctx: Ctx, agent: Agent): Agent {
  if (codingOn(ctx, agent) || !sessionHosted(ctx, agent)) return agent
  return { ...agent, plugins: [...ctx.plugins.idsFor(agent), PLUGIN_ID] }
}

export const NO_GIT_SESSION = 'code_pr needs a coding session in a git folder, and this Bot has none. Start one with the code tool in a repo first, then use code_pr on it.'

/** The one-line hint for a Bot with coding off while the owner has repos. */
export function offHint(ctx: Ctx, agent: Agent): string | undefined {
  if (codingOn(ctx, agent) || ctx.plugins.isOff(PLUGIN_ID)) return undefined
  const n = config(ctx).repos.length
  return n ? `Coding is off for you. The owner has repos (${n}); they can start a session from the Coding pane, or turn on Claude Code for you.` : undefined
}
