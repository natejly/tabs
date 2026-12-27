import type { Hono } from 'hono'
import { z } from 'zod'
import { listRow, pub } from './store.js'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { allSessions, adopt, isNativeEngine, listFor, previewFor, terminalSessions } from './import.js'
import { validId } from './nativesessions.js'
import { searchSessions } from './search.js'
import { setFlag } from './flags.js'
import { setTags } from './tags.js'
import { archiveSides } from './sidelife.js'
import { setArchived, setNeverAutoSettle, setSnooze, settledPage } from './lifecycle.js'
import { machineView } from './machines.js'
import { SNOOZE_FOREVER } from '@boathouse/protocol'
import { setUnread } from './unread.js'

const Adopt = z.object({ engine: z.string(), id: z.string().max(100), repo: z.string().min(1).max(200), botId: z.string().min(1).max(100) })
const Flag = z.object({ on: z.boolean() })

/** Import, search and the sessions list's pin/settle. All owner-only: the listing and previews carry the owner's private transcripts, and a phone or Bot never adopts. */
export function importRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code'
  app.get(`${B}/import`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const repo = c.req.query('repo')
    if (!repo) throw new HttpError(400, 'Say which repo')
    return c.json(await listFor(ctx, repo))
  })
  // Terminal CLI sessions on this computer (running ones in any folder): the owner's list for Hand to Bot.
  app.get(`${B}/import/terminals`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(await terminalSessions(ctx))
  })
  // Every Claude Code session on this computer, any folder: "resume any session".
  app.get(`${B}/import/all`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(await allSessions(ctx))
  })
  app.get(`${B}/import/transcript`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const engine = c.req.query('engine'), id = c.req.query('id')
    if (!isNativeEngine(engine) || !validId(id)) throw new HttpError(400, 'Not a session id')
    return c.json(await previewFor(ctx, engine, id))
  })
  app.post(`${B}/import/adopt`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Adopt.safeParse(await c.req.json().catch(() => null))
    if (!p.success || !isNativeEngine(p.data.engine)) throw new HttpError(400, 'Say the engine, session, repo and Bot')
    const r = await adopt(ctx, { engine: p.data.engine, id: p.data.id, repo: p.data.repo, agentId: p.data.botId })
    return c.json({ session: pub(r.session), already: r.already, ...(r.warning ? { warning: r.warning } : {}) })
  })
  app.get(`${B}/search`, (c) => {
    const no = denyNonOwner(c); if (no) return no
    const q = (c.req.query('q') ?? '').slice(0, 200)
    const n = Number(c.req.query('limit'))
    return c.json(searchSessions(ctx, q, Number.isFinite(n) && n > 0 ? Math.floor(n) : 30))
  })
  app.post(`${B}/sessions/:id/unread`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Flag.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'Say on: true or false')
    return c.json(pub(setUnread(ctx, c.req.param('id'), p.data.on)))
  })
  // Snooze (until a time, or SNOOZE_FOREVER; null wakes), archive, and "never auto-settle": the owner's own list state.
  app.post(`${B}/sessions/:id/snooze`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = z.object({ until: z.number().int().max(SNOOZE_FOREVER).nullable() }).safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'Say until: a time in milliseconds, or null to wake it')
    return c.json(pub(setSnooze(ctx, c.req.param('id'), p.data.until)))
  })
  app.post(`${B}/sessions/:id/archive`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Flag.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'Say on: true or false')
    const s = setArchived(ctx, c.req.param('id'), p.data.on)
    await archiveSides(ctx, s, p.data.on)
    return c.json(pub(s))
  })
  app.post(`${B}/sessions/:id/auto-settle`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = z.object({ never: z.boolean() }).safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'Say never: true or false')
    return c.json(pub(setNeverAutoSettle(ctx, c.req.param('id'), p.data.never)))
  })
  // The Settled section, a page at a time (newest settled first, or by creation).
  app.get(`${B}/settled`, (c) => {
    const no = denyNonOwner(c); if (no) return no
    const n = (k: string, d: number, max: number): number => { const v = Math.floor(Number(c.req.query(k))); return Number.isFinite(v) && v >= 0 ? Math.min(v, max) : d }
    return c.json(settledPage(ctx, { offset: n('offset', 0, 1e6), limit: Math.max(1, n('limit', 20, 100)), sort: c.req.query('sort') === 'created' ? 'created' : 'updated' }, (r) => listRow(pub(r, machineView(ctx)))))
  })
  app.post(`${B}/sessions/:id/tags`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = z.object({ tags: z.array(z.string().max(500)).max(100) }).safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'Say tags: a list of text')
    return c.json(pub(setTags(ctx, c.req.param('id'), p.data.tags)))
  })
  for (const flag of ['pinned', 'settled'] as const) {
    app.post(`${B}/sessions/:id/${flag === 'pinned' ? 'pin' : 'settle'}`, async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const p = Flag.safeParse(await c.req.json().catch(() => null))
      if (!p.success) throw new HttpError(400, 'Say on: true or false')
      return c.json(pub(setFlag(ctx, c.req.param('id'), flag, p.data.on)))
    })
  }
}
