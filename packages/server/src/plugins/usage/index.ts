import { USAGE_RANGES, type UsageRange, type UsageRangeResponse } from '@boathouse/protocol'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import type { PluginManifest } from '../types.js'
import { rangeReport } from './range.js'
import { limitsReport } from './limits.js'
import { threadUsage } from './thread.js'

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
  },
}
export default usage
