import type { Ctx } from '../../ctx.js'
import type { ThreadDriver } from '../types.js'
import { crews } from './store.js'

/** The crew thread: the transcript scope is the crew id. Step 3 puts the floor engine behind `send`. */
export const crewThreads: ThreadDriver = {
  owns: (ctx: Ctx, id) => !!crews(ctx).get(id),
  async send(ctx, req) {
    const crew = crews(ctx).get(req.agentId)!
    if (!ctx.tx.get(req.messageId)) ctx.tx.add(crew.id, crew.threadSessionId, { kind: 'user_message', text: req.text, initiator: 'user' }, undefined, req.messageId)
    return { dispatched: true, mode: 'started' }
  },
  interrupt: () => false,
}
