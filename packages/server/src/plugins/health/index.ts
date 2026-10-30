import { z } from 'zod'
import { log } from '../../log.js';
import type { PluginManifest } from '../types.js'
import { collectHealth, probeBins, publishHealth } from './check.js'
import { digestItem } from './digest.js'
import { countEvent } from '../../errors.js'
import { healthSummary } from './summary.js'

const DAY = 24 * 60 * 60 * 1000

const health: PluginManifest = {
  id: 'health',
  name: 'Health',
  icon: 'activity',
  version: '1.0.0',
  description: 'Daily check of connections, and the Dev mode health summary',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  start: (ctx) => {
    if (process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))) return () => {}
    const run = () => { try { publishHealth(ctx, collectHealth(ctx, probeBins())) } catch (e) { log.error('health', '[health]', { extra: e instanceof Error ? e.message : e }) } }
    const first = setTimeout(run, 15_000)
    const daily = setInterval(run, DAY)
    // Off by default; the interval re-reads the setting so the toggle needs no restart.
    const digest = setInterval(() => {
      try {
        const item = digestItem(healthSummary(ctx), ctx.settings.get().healthDigest, ctx.agents.ensureMain().id)
        if (item) ctx.inbox.publish(item)
      } catch (e) { log.error('health', '[health] digest failed', { extra: e instanceof Error ? e.message : e }) }
    }, DAY)
    first.unref()
    daily.unref()
    digest.unref()
    return () => { clearTimeout(first); clearInterval(daily); clearInterval(digest) }
  },
  // Routes are mounted whether or not the plugin is on for any Bot, so the daily check above is untouched.
  routes: (app, ctx) => {
    app.get('/api/health/summary', (c) => c.json(healthSummary(ctx)))
    app.post('/api/health/events', async (c) => {
      const b = z.object({ type: z.literal('reconnect'), count: z.number().int().min(1).max(100).optional() }).parse(await c.req.json())
      countEvent(b.type, b.count)
      return c.json({ ok: true })
    })
  },
}
export default health
