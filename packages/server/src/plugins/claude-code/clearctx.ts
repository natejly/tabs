import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { placeholderTitle } from './autotitle.js'
import { machineView } from './machines.js'
import { forgetConversation } from './rewind.js'
import { closeIdle, env as runEnv, ownerSend, save } from './runner.js'
import { addEvent, pub, sessions, type Rec } from './store.js'

export const CLEARED_TITLE = 'New session'
export const CLEARED_NOTE = 'Context cleared. The next message starts a fresh conversation in this same session.'

/** /clear: forget the conversation (both engines resume through `sdkSessionId`, so dropping it is what makes the next spawn start fresh) and retitle. Same id, folder, machine and settings. */
export function clearRec(s: Rec, words: string): void {
  forgetConversation(s)
  s.prompt = words
  s.title = words ? placeholderTitle(words) || CLEARED_TITLE : CLEARED_TITLE
}

export function clearRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/claude-code/sessions/:id/clear', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const id = c.req.param('id')
    const b = z.object({ prompt: z.string().optional(), keepTitle: z.boolean().optional() }).parse(await c.req.json().catch(() => ({})))
    const words = (b.prompt ?? '').trim()
    if (!sessions(ctx).get(id)) throw new HttpError(404, 'No such session')
    // A process waiting between turns is closed quietly (the next message resumes it); a turn in flight is not cut.
    if (sessions(ctx).get(id)!.live && !closeIdle(ctx, id)) throw new HttpError(409, 'A turn is running. Stop it or let it finish, then /clear.')
    const s = sessions(ctx).get(id)!
    const title = s.title
    clearRec(s, words)
    if (b.keepTitle && !words) s.title = title
    save(ctx, s, true)
    addEvent(ctx, id, { kind: 'note', text: CLEARED_NOTE })
    if (words) {
      await ownerSend(ctx, id, words, false) // a fresh conversation whose first message is these words
      runEnv.name(ctx, id, words, s.title) // the title comes from them the way a new session's does
    }
    return c.json(pub(sessions(ctx).get(id)!, machineView(ctx)))
  })
}
