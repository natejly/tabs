/**
 * The ONE way a Bot computer gets started. A runtime, container or image download happens only from here (or the Setup buttons in setup.ts),
 * and only for an owner action: a Start button, or the owner's own words in the chat. Everything else meets `ComputerOff` (off.ts);
 * the box manager refuses to create or start outside its `start` method, which no tool, timer or boot path calls.
 */
import os from 'node:os'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import type { ToolCtx, ToolDef } from '../../tools/types.js'
import { ComputerOff, OFF } from './off.js'
import { boxPrefs } from './boxes.js'
import { colimaMemoryGb } from './runtime.js'
import { sandboxFor } from './sandbox.js'
import { runSetup, setupError, underTest } from './setup.js'

/** Tests swap this: the real one may start the owner's runtime and build the image. */
export const hooks = { setup: async (ctx: Ctx): Promise<string | undefined> => { if (underTest()) return undefined; await runSetup(ctx); return setupError() } }

/** Owner actions only. `how` is for the audit log. */
export async function startComputer(ctx: Ctx, agentId: string, how: 'button' | 'chat'): Promise<void> {
  const problem = await hooks.setup(ctx)
  if (problem) throw new ComputerOff(problem)
  const box = sandboxFor(ctx, agentId)
  if (box.start) await box.start(agentId)
  else await box.exec(agentId, ':')
  ctx.audit.log('box_start', agentId, { agentId, how })
}

const ASK = /\b(?:start(?:\s+up)?|turn\s+on|switch\s+on|power\s+on|boot(?:\s+up)?|fire\s+up|spin\s+up|launch|run)\s+(?:(?:the|your|a|its|this|that|bot'?s)\s+)?(?:bot\s+)?(?:vm|virtual\s+machine|computer|container)\b(?=\s*(?:$|[.!,;?)]|(?:and|then|please|so|now|for|up|to)\b))|\bturn\s+(?:the|your|its)\s+(?:vm|computer)\s+on\b/i
const NO = /\b(?:don'?t|do\s+not|never|not|no|without|stop|didn'?t|did\s+you|why|before|if|unless|how)\b/i

/** Does this message of the owner's ask for the computer to be started? Short messages only, so pasted text cannot. */
export function asksToStart(text: string): boolean {
  if (text.length > 300) return false
  return text.split(/(?<=[.!?\n])\s+/).some((s) => { const m = ASK.exec(s); return !!m && !NO.test(s.slice(0, m.index)) })
}

/** One message grants one start: a computer stopped afterwards needs asking again. */
const used = new CtxWeakMap<Set<string>>()
export function ownerAsked(c: Pick<ToolCtx, 'ctx' | 't' | 'turn' | 'source' | 'isChild'>): boolean {
  if (c.source !== 'user' || c.isChild || !c.turn.messageId) return false
  // The newest message in this chat: the one the turn answers, or one the owner sent while it ran.
  const row = c.ctx.db.prepare("SELECT entry_id FROM entries WHERE agent_id=? AND session_id=? AND kind='user_message' ORDER BY seq DESC LIMIT 1").get(c.t.tAgentId, c.t.tSessionId) as { entry_id: string } | undefined
  const b = row && c.ctx.tx.get(row.entry_id)?.body
  if (!row || b?.kind !== 'user_message' || b.initiator !== 'user' || b.from || b.scripted || !asksToStart(b.text)) return false
  const seen = used.get(c.ctx) ?? used.set(c.ctx, new Set()).get(c.ctx)!
  if (seen.has(row.entry_id)) return false
  seen.add(row.entry_id)
  return true
}

/** One card per Bot and chat until it is answered. False when nobody can see it (a quiet run). */
export function offerStart(c: Pick<ToolCtx, 'ctx' | 't' | 'turn'>): boolean {
  if (c.turn.quiet) return false
  const { ctx, t } = c
  const open = ctx.db.prepare("SELECT 1 FROM entries WHERE agent_id=? AND session_id=? AND kind='widget' AND json_extract(data,'$.body.type')='computer.start' AND json_extract(data,'$.body.state')='active' AND json_extract(data,'$.body.data.agentId')=?").get(t.tAgentId, t.tSessionId, t.agent.id)
  if (open) return true
  const memoryGb = boxPrefs(ctx).get(t.agent.id)?.memoryGb ?? 2
  const data = { agentId: t.agent.id, bot: t.agent.name, memoryGb, ...(process.platform === 'darwin' ? { vmGb: colimaMemoryGb(os.totalmem()) } : {}) }
  ctx.tx.add(t.tAgentId, t.tSessionId, { kind: 'widget', pluginId: 'computer', type: 'computer.start', data, fallback: `${t.agent.name}'s computer is off. Start it in the app (it uses up to ${memoryGb} GB of memory).`, state: 'active' }, t.author)
  return true
}

/** A tool that needs the computer: started if the owner just asked for it, else the card and a plain "it is off". */
export function offAware(t: ToolDef): ToolDef { // a declaration: plugins wrap their tools while this module may still be loading (it imports them in a circle)
  return {
    ...t,
    async run(i, c) {
      try {
        return await t.run(i, c)
      } catch (e) {
        if (!(e instanceof ComputerOff) || e.message !== OFF) throw e
        if (ownerAsked(c)) { await startComputer(c.ctx, c.t.agent.id, 'chat'); return t.run(i, c) }
        throw new ComputerOff(`${OFF} ${offerStart(c) ? 'The owner now has a "Start the computer" card.' : 'Nobody is watching this run, so say in your answer that this step needs the computer.'}`)
      }
    },
  }
}
