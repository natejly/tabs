import crypto from 'node:crypto'
import type { CodeReviewNarrative, CodeReviewRes } from '@boathouse/protocol'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { HttpError, errMsg } from '../../util.js'
import { ownerOrReviewPhone, principalKind } from './ownerphone.js'
import { liveRec } from './runner.js'
import { scrubDiff } from './routes.git.js'
import { diffForModel, measure, modelInput, readNarrative, reviewFacts, SCHEMA, systemWith } from './reviewguide.js'
import { writerModel } from './prtext.js'
import { config, repoOf, sessions, type Rec } from './store.js'

const SOURCE = 'code-review-guide'
/** The last narrative per session, kept only while the measured facts are unchanged (in memory: a restart just asks the owner to press again). */
const written = new Map<string, { key: string; narrative: CodeReviewNarrative }>()
const busy = new Set<string>()
/** One guide per session per 10 s: a double click or a loop of presses is not ten model calls. */
const last = new Map<string, number>()
export const cooldown = { ms: 10_000 } // test seam
const keyOf = (v: unknown): string => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16)

/** The Review guide view of the coding tab. Both routes: the home device, or a paired iPhone only while "Let a paired phone review code" is on (the same check as the phone's other review reads); no other device and no Bot tool reaches the narrative. */
export function reviewRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code/sessions/:id/review'
  const own = (id: string): Rec => {
    const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    if (s.discardedAt) throw new HttpError(409, 'This session was discarded.')
    return s
  }
  app.get(B, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const s = own(c.req.param('id'))
    const facts = await reviewFacts(ctx, s)
    const w = written.get(s.id)
    return c.json({ facts, ...(w ? (w.key === keyOf(facts) ? { narrative: w.narrative } : { stale: w.narrative }) : {}) } satisfies CodeReviewRes)
  })
  // The owner's press of "Write guide": the only place a model is called. Input is the measured facts plus a capped, scrubbed diff; the agent's own words go in as labelled claims.
  app.post(`${B}/guide`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const s = own(c.req.param('id'))
    if (busy.has(s.id)) throw new HttpError(409, 'A guide is already being written for this session.')
    if (Date.now() - (last.get(s.id) ?? 0) < cooldown.ms) throw new HttpError(409, 'A guide was just written. Wait a few seconds before writing another.')
    busy.add(s.id)
    try {
      const { facts, raw } = await measure(ctx, s)
      if (!facts.files.length) throw new HttpError(409, facts.note ?? 'There are no changes to write a guide for.')
      const base = s.result?.baseSha ?? s.ship?.baseSha ?? s.result?.base ?? s.ship?.base ?? repoOf(ctx, s.repoId)?.base ?? ''
      const user = modelInput(ctx, facts, s.lastText, await diffForModel(s, facts, raw, base, scrubDiff))
      const model = writerModel(config(ctx).reviewModel, ctx.settings.lowModel(ctx.agents.get(s.agentId)))
      const t0 = Date.now() - 50
      last.set(s.id, Date.now())
      let out: unknown
      try { out = await ctx.claude.review({ model, system: systemWith(config(ctx).reviewNotes), user, schema: SCHEMA, agentId: s.agentId, sessionId: s.id, source: SOURCE }) } catch (e) { throw new HttpError(409, `The guide could not be written: ${redactSecrets(errMsg(e)).slice(0, 200)}`) }
      const n = readNarrative(out, facts)
      if (!n) throw new HttpError(409, 'The model did not return a usable guide. Press Write guide to try again.')
      const spent = ctx.db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(usd),0) AS usd FROM usage_calls WHERE session_id=? AND source=? AND at>=?').get(s.id, SOURCE, t0) as { n: number; usd: number }
      const narrative: CodeReviewNarrative = { ...n, model, ...(spent.n ? { costUsd: spent.usd } : {}), at: Date.now() }
      written.set(s.id, { key: keyOf(facts), narrative })
      ctx.audit.log('code_review_guide', s.agentId, { sessionId: s.id, model, by: principalKind(c) === 'owner' ? 'owner' : 'phone' })
      return c.json({ facts, narrative } satisfies CodeReviewRes)
    } finally { busy.delete(s.id) }
  })
}
