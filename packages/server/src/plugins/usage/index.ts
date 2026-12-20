import { USAGE_RANGES, type UsageRange, type UsageRangeResponse } from '@boathouse/protocol'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import type { PluginManifest } from '../types.js'
import { rangeReport } from './range.js'
import { limitsReport } from './limits.js'
import { threadUsage } from './thread.js'
import { denyNonOwner } from '../../auth.js'
import { HttpError } from '../../util.js'
import { consumeCodexCredit } from '../codex-cli/credits.js'
import { claudeVersion, consumeClaudeCredit, creditRequestId, readClaudeAuth, redeem, ResetError } from './credits.js'
import { consumeHubCredit, SourceError } from './quota.js'
import { addSource, deps, editSource, forgetSources, hubOf, listSources, removeSource, sourceBody, testSource } from './sources.js'
import { forgetCredits } from './limits.js'

/** Usage page report for a period. Accounting itself (ctx.usage, the ledger) stays core storage; this reporting route is the feature. */
export const usageRangeReport = (ctx: Ctx, range: UsageRange, granularity?: 'hour' | 'day'): UsageRangeResponse =>
  rangeReport(ctx.db, { range, now: ctx.usage.now(), timezone: ctx.settings.get().timezone, granularity, config: ctx.settings.get().usageConfig })

const usage: PluginManifest = {
  id: 'usage',
  halt: () => 0, // no agent work
  name: 'Usage',
  icon: 'activity',
  version: '1.0.0',
  description: 'The Usage page report (spend by day, Bot, model, feature and payer)',
  tools: [],
  hot: [],
  collections: ['usage_sources'],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  // Mounted whether or not the plugin is on for any Bot, like health's routes.
  routes: (app, ctx) => {
    app.get('/api/usage', (c) => c.json(ctx.usage.report(Math.min(Math.max(Number(c.req.query('days')) || 7, 1), 90))))
    app.get('/api/usage/thread/:sid', (c) => c.json(threadUsage(ctx.db, c.req.param('sid'))))
    app.get('/api/usage/range', (c) => c.json(usageRangeReport(ctx, z.enum(USAGE_RANGES).catch('7d').parse(c.req.query('range')), c.req.query('granularity') === 'hour' ? 'hour' : 'day')))
    app.get('/api/usage/limits', async (c) => c.json(await limitsReport(ctx, c.req.query('refresh') === '1')))
    // Outside quota sources (an HTTP endpoint or a CLIProxyAPI-style hub). Owner only; every route refuses while Settings > Usage has them off.
    const gate = (c: Parameters<typeof denyNonOwner>[0], what: 'enabled' | 'resetCredits') => denyNonOwner(c) ?? (ctx.settings.get().usageSources[what] ? undefined : (c as unknown as { json(b: unknown, s: 409): Response }).json({ error: what === 'enabled' ? 'Outside quota sources are off in Settings' : 'Reset credits are off in Settings' }, 409))
    app.get('/api/usage/sources', (c) => gate(c, 'enabled') ?? c.json({ sources: listSources(ctx) }))
    app.post('/api/usage/sources', async (c) => gate(c, 'enabled') ?? c.json({ sources: addSource(ctx, sourceBody.parse(await c.req.json())) }))
    app.post('/api/usage/sources/test', async (c) => gate(c, 'enabled') ?? c.json(await testSource(ctx, sourceBody.parse(await c.req.json()))))
    app.patch('/api/usage/sources/:id', async (c) => gate(c, 'enabled') ?? c.json({ sources: editSource(ctx, c.req.param('id'), z.object({ label: z.string().trim().max(80), profile: sourceBody.shape.profile, key: z.string().max(700).nullable() }).partial().parse(await c.req.json())) }))
    app.delete('/api/usage/sources/:id', (c) => gate(c, 'enabled') ?? c.json({ sources: removeSource(ctx, c.req.param('id')) }))
    // "Use reset": spends one banked credit. The owner confirms in the page first; the key makes a retry after a timeout safe.
    app.post('/api/usage/reset', async (c) => {
      const no = gate(c, 'resetCredits'); if (no) return no
      const b = z.object({ provider: z.enum(['claude', 'codex']), creditId: z.string().max(80).optional(), sourceId: z.string().max(80).optional(), accountId: z.string().max(200).optional() }).parse(await c.req.json())
      try {
        const done = async () => {
          if (b.sourceId) {
            if (b.provider !== 'codex' || !b.accountId || !b.creditId) throw new HttpError(400, 'Only Codex credits of a hub account can be redeemed here')
            const hub = await hubOf(ctx, b.sourceId)
            const id = creditRequestId(b.accountId, b.creditId)
            return redeem(`hub:${b.sourceId}:${b.accountId}`, () => consumeHubCredit(deps.fetch, hub, b.accountId!, b.creditId!, id), () => true, id)
          }
          if (b.provider === 'codex') return { outcome: await redeem('codex', (key) => consumeCodexCredit(key)) }
          if (!b.creditId) throw new HttpError(400, 'Choose which reset to use')
          return { outcome: await redeem('claude', (key) => consumeClaudeCredit(deps.fetch, readClaudeAuth(), claudeVersion(), b.creditId!, key), (e) => e instanceof ResetError && e.settled) }
        }
        const r = await done()
        ctx.audit.log('usage_reset_credit', undefined, { provider: b.provider, outcome: r.outcome, hub: !!b.sourceId })
        forgetSources(); forgetCredits()
        return c.json(r)
      } catch (e) {
        if (e instanceof HttpError) throw e
        throw new HttpError(503, e instanceof ResetError || e instanceof SourceError ? e.message : 'The reset could not be redeemed. Check the limits again before trying once more.')
      }
    })
  },
}
export default usage
