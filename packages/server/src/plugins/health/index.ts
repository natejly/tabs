import { z } from 'zod'
import { log } from '../../log.js';
import type { PluginManifest } from '../types.js'
import { collectHealth, forOwner, probeBins, publishHealth, RESUME_HALT, watchDisk, watchResume, watchUnattended } from './check.js'
import { HttpError } from '../../util.js'
import { digestItem } from './digest.js'
import { publishRestore, RESTORE_READ } from './restored.js'
import { clearRestore } from '../../db.js'
import { countEvent, recentErrors, watchRepeats } from '../../errors.js'
import { healthSummary } from './summary.js'
import { pluginHealth } from '../pluginhealth.js'
import path from 'node:path'
import { denyNonApp, denyNonOwner } from '../../auth.js'
import { redact } from '../../redact.js'
import { backgroundPaused, touchLease } from './background.js'
import { childTree, forceStop, historySince, hostPressure, sample, signalChild, sys } from './host.js'
import { collect, collectNow, monitorHealth, operations, resourceHistory, latestReading, serverHost, SAMPLE_MS, CATEGORY_LABELS } from './resources.js'
import { checkEndpoint, configure, exportRound, exportStatus, publicEndpoints, runningEndpoints, SIGNALS } from './otlp.js'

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
    // Process history for Diagnostics: one `ps` every 30 s, skipped while background work is paused.
    // The same `ps` feeds the resource monitor and the OpenTelemetry export (endpoints are fixed for this run: saved changes apply on restart).
    configure(ctx)
    const sampler = setInterval(() => {
      if (backgroundPaused(ctx)) return
      void (async () => {
        const t0 = Date.now()
        const procs = await sys.ps()
        await sample(t0, process.pid, procs)
        await exportRound(ctx, collect(procs, t0, t0))
      })().catch(() => {})
    }, SAMPLE_MS)
    sampler.unref()
    const stopRepeats = watchRepeats(() => { clearTimeout(repeat); repeat = setTimeout(check, UNATTENDED_CHECK_MS); repeat.unref() })
    return () => { clearInterval(sampler); clearTimeout(repeat); stopRepeats(); clearTimeout(first); clearInterval(daily); stopWatch(); stopUnattended(); stopDisk() }
  },
  // Not in start(): the main Bot, whose chat gets the card, exists only from here on.
  booted: publishRestore,
  inbox: {
    // Same effect as /api/resume with resumeHaltPaused, for the row's button. Never while Stop all is on.
    act: async (ctx, _item, action) => {
      if (action.id === RESTORE_READ) return clearRestore(ctx.db)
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
    // Host pressure: this computer measured now, the others from their daemon's last poll (the sidebar notice and the Details row).
    app.get('/api/health/pressure', async (c) => denyNonApp(c) ?? c.json(await hostPressure(ctx)))
    app.post('/api/health/pressure/force-stop', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = z.object({ sessionId: z.string().min(1).max(100) }).parse(await c.req.json())
      return c.json({ ok: true, ...(await forceStop(ctx, b.sessionId)) })
    })
    // A client that is showing a scope (a coding session) renews its lease; Battery saver fetches only for leased scopes.
    app.post('/api/health/lease', async (c) => {
      const no = denyNonApp(c); if (no) return no
      const b = z.object({ scopes: z.array(z.string().min(1).max(100)).max(20) }).parse(await c.req.json())
      for (const sc of b.scopes) touchLease(sc)
      return c.json({ ok: true })
    })
    // Diagnostics (Dev mode): the server's child processes, their history and the log folder.
    app.get('/api/health/diagnostics', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const win = z.coerce.number().int().min(60_000).max(3_600_000).catch(900_000).parse(c.req.query('window'))
      const errs = recentErrors()
      const common = new Map<string, number>()
      for (const e of errs) { const k = redact(e.msg).slice(0, 160); common.set(k, (common.get(k) ?? 0) + 1) }
      return c.json({
        pid: process.pid,
        processes: childTree(await sys.ps()),
        history: historySince(win),
        logsDir: path.join(ctx.cfg.dataRoot, 'logs'),
        failures: { latest: errs.slice(0, 5).map((e) => ({ ts: e.ts, surface: e.surface, msg: redact(e.msg).slice(0, 300) })), common: [...common].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([msg, n]) => ({ msg, n })) },
      })
    })
    // Resource monitor (Dev mode Diagnostics): footprint, history, process tree by category, I/O per operation, monitor health.
    app.get('/api/health/resources', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const win = z.coerce.number().int().min(60_000).max(3_600_000).catch(900_000).parse(c.req.query('window'))
      const latest = latestReading() ?? (await collectNow())
      return c.json({ latest: latest ?? null, history: resourceHistory(win), health: monitorHealth(), host: serverHost(), operations: operations(), labels: CATEGORY_LABELS, sampleMs: SAMPLE_MS })
    })
    app.post('/api/health/resources/retry', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      await collectNow()
      return c.json({ health: monitorHealth() })
    })
    // OpenTelemetry export: what is saved, what this run of the server uses, how the last send went. Header values never leave the server.
    app.get('/api/health/otlp', (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json({ saved: ctx.settings.get().telemetry, running: publicEndpoints(runningEndpoints()), status: exportStatus() })
    })
    app.post('/api/health/otlp/check', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = z.object({ signal: z.enum(SIGNALS as [string, ...string[]]), url: z.string().max(500) }).parse(await c.req.json())
      return c.json(await checkEndpoint(b.signal as (typeof SIGNALS)[number], b.url))
    })
    app.post('/api/health/processes/signal', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = z.object({ pid: z.number().int().min(2), signal: z.enum(['SIGINT', 'SIGKILL']) }).parse(await c.req.json())
      if (!(await signalChild(b.pid, b.signal))) return c.json({ error: 'Not a process of this server' }, 404)
      ctx.audit.log('process_signal', undefined, { pid: b.pid, signal: b.signal })
      return c.json({ ok: true })
    })
  },
}
export default health
