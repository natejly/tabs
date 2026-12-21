import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'
import { log } from '../log.js'
import { errMsg } from '../util.js'

/** What the model gets when a plugin's scrub could not run: the text is dropped, never passed on unchecked. */
export const SCRUB_FAILED = 'Error: this result was withheld because a safety filter that removes saved passwords and imported cookies failed, so the text could not be checked.'

/** Runs every plugin's `scrubToolResult` over a tool result. Fails closed: if one throws (or returns something that is not text), the whole result is replaced by `SCRUB_FAILED`, since the hook's job is keeping secrets from the model. */
export function scrubByPlugins(ctx: Ctx, agent: Agent, tool: string, text: string): string {
  for (const m of ctx.plugins.list()) {
    if (!m.scrubToolResult) continue
    try {
      const out = m.scrubToolResult(ctx, agent, tool, text) as unknown
      if (typeof out !== 'string') throw new Error('returned no text')
      text = out
    } catch (e) {
      log.error('plugin', `[plugin ${m.id}] scrubToolResult failed, result withheld: ${errMsg(e)}`)
      return SCRUB_FAILED
    }
  }
  return text
}
