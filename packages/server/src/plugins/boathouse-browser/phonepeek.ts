import type { Hono } from 'hono'
import { mayDrive, ownerOrWatchPhone } from './phonegate.js'
import { feedFor } from './view.js'
import { CHOOSER_MAX_BYTES } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { CtxWeakMap } from '../../rawctx.js'
import * as B from './session.js'

/** The body, counted as it streams: past `max` bytes the read stops and the request is refused, whatever Content-Length said (a chunked body has none, and a header can lie). */
export async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<Buffer> {
  const parts: Uint8Array[] = []
  let n = 0
  const r = body?.getReader()
  try {
    for (;;) {
      const x = await r?.read()
      if (!x || x.done) break
      n += x.value.byteLength
      if (n > max) throw new HttpError(413, 'That file is larger than 100 MB')
      parts.push(x.value)
    }
  } catch (e) { await r?.cancel().catch(() => {}); throw e }
  return Buffer.concat(parts)
}

/** Same one-picture-a-second pace as the desktop peek (peek.ts PEEK_MS). */
export const PHONE_FRAME_MS = 1000
const last = new CtxWeakMap<Map<string, { at: number; body: unknown }>>()

/**
 * Read-only watch of the Bots' browsers for the phone (P05c): `GET /api/boathouse-browser/phone/tabs` lists the running ones, `/phone/:id/frame` is one JPEG
 * of the tab the Bot last used (the owner's own tab when it was handed to the Bot). Like the desktop peek it never starts a browser and never touches lastUsed,
 * so it cannot keep an idle browser alive; there is no input route at all.
 */
export function phonePeekRoutes(app: Hono, ctx: Ctx): void {
  const gate = (h: (c: any) => Promise<Response>) => async (c: any) => { const no = ownerOrWatchPhone(ctx, c); if (no) return no; if (ctx.settings.get().halted) return c.json({ error: 'Stopped' }, 403); return h(c) } // eslint-disable-line @typescript-eslint/no-explicit-any
  app.get('/api/boathouse-browser/phone/tabs', gate(async (c) => c.json({ browsers: await Promise.all([...B.browsersOf(ctx).sessions.values()].map(async (s) => {
    const all = await B.pages(s).catch(() => [])
    const t = all.find((x) => x.targetId === s.current) ?? all[0]
    return { agentId: s.agentId, name: ctx.agents.get(s.agentId)?.name ?? '', url: (t?.url ?? '').slice(0, 2048), title: (t?.title ?? '').slice(0, 200), tabs: all.length, startedAt: s.startedAt }
  })) })))
  app.get('/api/boathouse-browser/phone/:id/frame', gate(async (c) => {
    const id = c.req.param('id')
    const s = B.browsersOf(ctx).sessions.get(id)
    if (!s) throw new HttpError(404, "That Bot's browser is not running")
    const m = last.get(ctx) ?? last.set(ctx, new Map()).get(ctx)!
    const hit = m.get(id)
    if (hit && Date.now() - hit.at < PHONE_FRAME_MS) return c.json(hit.body)
    const all = await B.pages(s)
    const t = all.find((x) => x.targetId === s.current) ?? all[0]
    if (!t) throw new HttpError(404, 'No tab is open')
    const sid = await B.sidOf(s, t.targetId)
    const [shot, lm] = await Promise.all([
      s.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 45 }, sid) as Promise<{ data: string }>,
      s.cdp.send('Page.getLayoutMetrics', {}, sid) as Promise<{ cssVisualViewport?: { clientWidth: number; clientHeight: number } }>,
    ])
    const body = { data: shot.data, w: lm.cssVisualViewport?.clientWidth ?? 0, h: lm.cssVisualViewport?.clientHeight ?? 0, url: (t.url ?? '').slice(0, 2048), title: (t.title ?? '').slice(0, 200) }
    m.set(id, { at: Date.now(), body })
    return c.json(body)
  }))
  // A file for the file chooser a streamed tab opened (P77): the owner, or a phone that may take control. One file a request, the last one (`last=1`) hands them to the page.
  app.post('/api/boathouse-browser/:id/chooser', async (c: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const no = ownerOrWatchPhone(ctx, c); if (no) return no
    if (ctx.settings.get().halted) return c.json({ error: 'Stopped' }, 403)
    const owner = (c.get('principal') as { kind: string } | undefined)?.kind === 'owner'
    if (!mayDrive(ctx, owner ? 'owner' : 'phone')) return c.json({ error: 'Turn on "Let a paired phone take control of Bot browsers" in Browser settings to send files' }, 403)
    const id = c.req.param('id')
    if (ctx.agents.get(id)?.kind !== 'bot') throw new HttpError(404, 'No such Bot')
    if (Number(c.req.header('content-length') ?? 0) > CHOOSER_MAX_BYTES) throw new HttpError(413, 'That file is larger than 100 MB')
    const bytes = await readCapped(c.req.raw.body, CHOOSER_MAX_BYTES)
    try { return c.json({ staged: await feedFor(ctx, id).stage(c.req.query('name') ?? 'file', bytes, c.req.query('last') === '1') }) } catch (e) { throw new HttpError(409, (e as Error).message) }
  })
}
