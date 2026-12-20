import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, uid } from '../../util.js'
import { editWidget, listWidgets, widgetsOf } from './store.js'

const edits = z.object({
  items: z.array(z.object({ element: z.number().int(), item: z.number().int(), text: z.string(), done: z.boolean() })).max(100).default([]),
  counters: z.array(z.object({ element: z.number().int(), label: z.string(), value: z.number().int() })).max(100).default([]),
})
export function widgetRoutes(app: Hono, ctx: Ctx): void {
  const mine = (id: string) => widgetsOf(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such widget') })()
  app.get('/api/home-widgets', (c) => c.json({ widgets: listWidgets(ctx) }))
  // The phone's ticks and counter taps, as absolute values; taps on elements the agent has since moved or renamed are skipped.
  app.post('/api/home-widgets/:id/edits', async (c) => {
    const r = editWidget(ctx, c.req.param('id'), edits.parse(await c.req.json()))
    return c.json(r)
  })
  // A prompt button: the stored text goes to the chat that made the widget, as the owner's tap (scripted, so a safety check never reads it as typed words).
  // A runTask button runs one of that Bot's own routines, nothing else.
  app.post('/api/home-widgets/:id/press', async (c) => {
    const w = mine(c.req.param('id'))
    const b = z.object({ element: z.number().int(), index: z.number().int().optional() }).parse(await c.req.json())
    const e = w.elements[b.element]
    const btn = e?.type === 'row' ? e.items[b.index ?? -1] : e
    if (btn?.type !== 'button') throw new HttpError(404, 'No such button')
    const a = btn.action
    if (a.type === 'prompt') {
      await ctx.loop.sendPrompt({ agentId: w.agentId, messageId: uid(), text: a.text, initiator: 'user', scripted: true, queue: true, ...(w.sessionId ? { sessionId: w.sessionId } : {}) })
      return c.json({ ok: true })
    }
    if (a.type === 'runTask') {
      if (ctx.scheduler.get(a.taskId)?.agentId !== w.agentId) throw new HttpError(404, 'That Bot has no such routine')
      ctx.scheduler.runNow(a.taskId)
      return c.json({ ok: true })
    }
    return c.json({ ok: true, url: a.url })
  })
  app.delete('/api/home-widgets/:id', (c) => { const no = denyNonOwner(c); if (no) return no; mine(c.req.param('id')); widgetsOf(ctx).del(c.req.param('id')); return c.json({ ok: true }) })
}
