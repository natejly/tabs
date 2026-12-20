import fs from 'node:fs'
import path from 'node:path'
import { ownerOnly } from '../../auth.js'
import { HttpError } from '../../util.js'
import { offline } from '../../offline.js'
import { BusySet } from '../keepawake/awake.js'
import { resetCliCache } from '../claude-code/cli.js'
import { forgetCodexLookup } from '../codex-cli/cli.js'
import { forgetCursorLookup } from '../cursor-cli/cli.js'
import { forgetGrokLookup } from '../grok-cli/cli.js'
import { engineChanged } from '../claude-code/clistate.js'
import type { PluginManifest } from '../types.js'
import { byId, PROVIDERS } from './catalog.js'
import { asManifest, type Manifest } from './compat.js'
import { BUNDLED } from './manifest.js'
import { latestOf, releasedAt } from './registry.js'
import { exec, versionOf } from './run.js'
import { ProviderUpdates } from './service.js'

/** The repository's copy of the compatibility manifest: newer than the one bundled when CLIs shipped since this build. */
export const MANIFEST_URL = 'https://raw.githubusercontent.com/natejly/tabs/main/docs/cli-manifest.json'
const HOUR = 3600_000

/**
 * Coding CLI maintenance (Settings > Models, the sidebar Update button): which of Claude Code, Codex, Cursor and Grok are installed, how far behind,
 * the install and update through the install's own owner (Homebrew, npm, the CLI's updater), the version advisory manifest and the opt-in
 * automatic update. Never signs in and never makes a model call. Owner only; update checks off means no network request.
 */
const providerupdates: PluginManifest = {
  id: 'providerupdates',
  halt: () => 0, // no agent work
  name: 'CLI updates',
  icon: 'download',
  version: '1.0.0',
  description: 'Install and update the coding CLIs, with version advisories',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  routes: (app, ctx) => {
    const cacheFile = path.join(ctx.cfg.dataRoot, 'cli-manifest.json')
    let manifest: Manifest = BUNDLED
    try { const c = asManifest(JSON.parse(fs.readFileSync(cacheFile, 'utf8'))); if (c && c.updated >= BUNDLED.updated) manifest = c } catch { /* none cached */ }
    const busy = new BusySet()
    for (const a of ctx.agents.list()) busy.agent(a)
    for (const t of ctx.tasks.list()) busy.task(t)
    ctx.hub.subscribe((ch, p) => { if (ch === 'agent') busy.agent(p as Parameters<BusySet['agent']>[0]); else if (ch === 'task') busy.task(p as Parameters<BusySet['task']>[0]) })
    const svc = new ProviderUpdates({
      providers: PROVIDERS, version: versionOf, latest: (p) => latestOf(p), released: (p, v) => releasedAt(p, v), exec, now: Date.now,
      manifest: () => manifest, busy: () => busy.size > 0, checks: () => ctx.settings.get().providerUpdateChecks !== false, auto: () => ctx.settings.get().autoUpdateProviders === true, offline: offline(),
      changed: () => { resetCliCache(); forgetCodexLookup(); forgetCursorLookup(); forgetGrokLookup(); engineChanged() },
    })
    const refreshManifest = async () => {
      if (offline() || ctx.settings.get().providerUpdateChecks === false) return
      try {
        const r = await fetch(MANIFEST_URL, { signal: AbortSignal.timeout(15_000) })
        const m = r.ok ? asManifest(await r.json()) : undefined
        if (m && m.updated >= manifest.updated) { manifest = m; fs.writeFileSync(cacheFile, JSON.stringify(m)) }
      } catch { /* private repository or offline: the bundled copy stands */ }
    }
    // A sealed server (tests, e2e) never starts the timers; the routes still answer from local facts.
    if (!offline()) {
      const tick = () => { void refreshManifest().then(() => svc.autoUpdate()).catch(() => {}) }
      setTimeout(tick, 60_000).unref(); setInterval(tick, 6 * HOUR).unref()
    }
    app.use('/api/provider-updates', ownerOnly)
    app.use('/api/provider-updates/*', ownerOnly)
    app.get('/api/provider-updates', async (c) => { await svc.refresh(c.req.query('refresh') === '1'); return c.json(svc.state()) })
    // The job runs on after the answer: the page polls GET for its log and results. run() claims the one job slot before its first await, so `running` is already true here.
    const begin = (go: () => Promise<boolean>) => { if (svc.running) throw new HttpError(409, 'Another install or update is running'); void go().catch(() => {}); return svc.state() }
    app.post('/api/provider-updates/update-all', async (c) => { await svc.refresh(); return c.json(begin(() => svc.updateAll())) })
    app.post('/api/provider-updates/cancel', (c) => { svc.cancel(); return c.json(svc.state()) })
    app.post('/api/provider-updates/:id/:op', async (c) => {
      const id = c.req.param('id'), op = c.req.param('op')
      if (!byId(id) || (op !== 'install' && op !== 'update')) throw new HttpError(404, 'No such provider or action')
      await svc.refresh()
      const row = svc.rows().find((r) => r.id === id)!
      if (op === 'install' && row.installed) throw new HttpError(409, `${row.name} is already installed`)
      if (op === 'update' && !row.installed) throw new HttpError(409, `${row.name} is not installed`)
      return c.json(begin(() => (op === 'install' ? svc.install(id) : svc.update(id))))
    })
  },
}
export default providerupdates
