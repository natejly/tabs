import type { CodeSentMessage } from '@boathouse/protocol'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { events, sessions } from './store.js'

const KEPT = 200

/** The messages sent into a session and who sent each, for `tabs thread show --json`. A preview only: the `tabs` command runs in a Bot's shell too, and needs no transcript. */
export function sentMessages(ctx: Ctx, id: string): CodeSentMessage[] {
  const out: CodeSentMessage[] = []
  for (let after = 0; ;) {
    const page = events(ctx, id, after, 1000)
    if (!page.length) return out
    for (const e of page) if (e.kind === 'note' && e.from) out.push({ seq: e.seq, at: e.at, from: e.from, ...(e.botId ? { botId: e.botId } : {}), ...(e.name ? { name: e.name } : {}), text: e.text.slice(0, 200) })
    if (out.length > KEPT) out.splice(0, out.length - KEPT)
    after = page[page.length - 1]!.seq
  }
}

export function threadCliRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/claude-code/sessions/:id/messages', (c) => {
    const id = c.req.param('id')
    if (!sessions(ctx).get(id)) throw new HttpError(404, 'No such session')
    return c.json(sentMessages(ctx, id))
  })
}
