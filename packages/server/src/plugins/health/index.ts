import { z } from 'zod'
import { log } from '../../log.js';
import type { PluginManifest } from '../types.js'
import { collectHealth, forOwner, probeBins, publishHealth, RESUME_HALT, watchDisk, watchResume, watchUnattended } from './check.js'
import { HttpError } from '../../util.js'
import { digestItem } from './digest.js'
import { countEvent, watchRepeats } from '../../errors.js'
import { healthSummary } from './summary.js'
import { pluginHealth } from '../pluginhealth.js'

const DAY = 24 * 60 * 60 * 1000
/** Same as the boot delay: lets the Resume dialog finish before the check looks at routines. */
const RESUME_CHECK_MS = 15_000
/** Short: the check only reads settings and routines. */
const UNATTENDED_CHECK_MS = 1_000
/** statfs is cheap; the full check only reruns when the band changes. */
const DISK_CHECK_MS = 3_600_000

const health: PluginManifest = {
  id: 'health',
  halt: () => 0, // start() is a daily check timer (read-only probes, inbox digest); not agent work
  name: 'Health',
  icon: 'activity',
  version: '1.0.0',
  description: 'Daily check of connections, and the Dev mode health summary',
  capabilities: ['host_shell', 'gate'], // ctx.bridge only; no host_* tool surface, so the gate is unchanged
  collections: ['health_state'],
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  start: (ctx) => {
    if (process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))) return () => {}
    const check = () => {
      try { publishHealth(ctx, forOwner(ctx, collectHealth(ctx, probeBins()))) } catch (e) { log.error('health', '[health]', { extra: e instanceof Error ? e.message : e }) }
    }
    const run = () => {
      check()
      // Same schedule as the check, so a daily-restarted app still gets it. Off by default; the per-day id makes repeats replace.
      try {
        const item = digestItem(healthSummary(ctx), ctx.settings.get().healthDigest, ctx.agents.ensureMain().id)
        if (item) ctx.inbox.publish(item)
      } catch (e) { log.error('health', '[health] digest failed', { extra: e instanceof Error ? e.message : e }) }
    }
    const first = setTimeout(run, 15_000)
    const daily = setInterval(run, DAY)
    first.unref()
    daily.unref()
    const stopWatch = watchResume(ctx, check, RESUME_CHECK_MS)
    const stopUnattended = watchUnattended(ctx, check, UNATTENDED_CHECK_MS)
    const stopDisk = watchDisk(ctx, check, DISK_CHECK_MS)
    let repeat: ReturnType<typeof setTimeout> | undefined
    const stopRepeats = watchRepeats(() => { clearTimeout(repeat); repeat = setTimeout(check, UNATTENDED_CHECK_MS); repeat.unref() })
    return () => { clearTimeout(repeat); stopRepeats(); clearTimeout(first); clearInterval(daily); stopWatch(); stopUnattended(); stopDisk() }
  },
  inbox: {
    // Same effect as /api/resume with resumeHaltPaused, for the row's button. Never while Stop all is on.
    act: async (ctx, _item, action) => {
      if (action.id !== RESUME_HALT) throw new HttpError(400, 'Not an action of this item')
      if (ctx.settings.get().halted) throw new HttpError(409, 'Stop all is still on. Press Resume first, then resume the routines.')
      let n = 0
      for (const r of ctx.scheduler.list()) if (r.paused && r.pausedBy === 'halt') (ctx.scheduler.update(r.id, { paused: false }), n++)
      ctx.audit.log('kill_switch', undefined, { action: 'resume-routines', resumedHaltPaused: n, via: 'inbox' })
      publishHealth(ctx, forOwner(ctx, collectHealth(ctx, probeBins())))
    },
  },
  // Routes are mounted whether or not the plugin is on for any Bot, so the daily check above is untouched.
  routes: (app, ctx) => {
    app.get('/api/health/summary', (c) => c.json({ ...healthSummary(ctx), ...pluginHealth(ctx) }))
    app.post('/api/health/events', async (c) => {
      const b = z.object({ type: z.literal('reconnect'), count: z.number().int().min(1).max(100).optional() }).parse(await c.req.json())
      countEvent(b.type, b.count)
      return c.json({ ok: true })
    })
  },
}
export default health
