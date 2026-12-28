import fs from 'node:fs'
import { backgroundPaused, scaledMs } from '../health/background.js'
import { CODE_ENGINES } from '@tabs/protocol'
import type { Hono } from 'hono'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { swr, type Swr } from '../../swr.js'
import { forgetProbes } from './caps.js'
import { onEngineChange } from './clistate.js'
import { registeredEngines } from './engines.js'
import { defaultModel } from './defaultmodel.js'
import { engineView, engineViews, isShortList, ownerEnv, TOO_SLOW, type EngineView } from './ownerstart.js'
import { isServerMachine } from './machines.js'
import { peerForMachine, relayJson } from './peers.js'
import { env as runnerEnv } from './runner.js'
import { config } from './store.js'

/**
 * The New tab's "start coding" list (engines, readiness, models), cached so /c never waits on a CLI.
 * Served at once from memory (stale-while-revalidate, ../../swr.ts) and refreshed in the background: at boot, every minute, and whenever something that changes the answer happens:
 *  - an engine binary appeared, vanished or changed (a cheap stat fingerprint, checked on every request and every tick),
 *  - a sign-in, sign-out or account change (engineChanged(), clistate.ts),
 *  - a plugin turned on or off, or the CLI path setting changed (the fingerprint reads them; a settings event triggers the check),
 *  - a computer going online or offline (machine events).
 * Only the very first ask, with nothing cached, waits (bounded). A start still checks the one engine it needs live (ownerstart.ts) and refuses a stale "ready".
 */
const TICK_MS = 60_000
const DEGRADED_TTL_MS = 10_000 // a probe that timed out or fell back to the short model list is retried soon, not kept for two minutes
const LOAD_TIMEOUT_MS = 20_000

export interface StartEnginesRes { engines: EngineView[]; /** When this list was measured (ms). */ at: number; /** A refresh is running or due; the list shown may be a little old. */ stale: boolean }

const degraded = (v: EngineView[]): boolean => v.some((e) => e.hint === TOO_SLOW || (!ownerEnv.fake && e.id === 'claude-code' && e.ready && isShortList(e.models)))
interface Entry { cache: Swr<EngineView[]>; fp: string; fpAt: number; online: Map<string, boolean> }
const entries = new CtxWeakMap<Entry>()

/** What the answer depends on that is cheap to read: the binaries (path + mtime), the plugin switches and the CLI path setting. */
function fingerprint(ctx: Ctx): string {
  const claude = (() => { try { const p = runnerEnv.resolveCli(config(ctx).cliPath); return p ? `${p}:${fs.statSync(p).mtimeMs}` : 'sdk' } catch { return 'missing' } })()
  const others = registeredEngines().map((e) => { try { return `${e.id}=${e.fingerprint?.(ctx) ?? ''}` } catch { return `${e.id}=?` } }).join(',')
  return [claude, others, `off:${['claude-code', 'codex-cli', 'cursor-cli', 'grok-cli'].filter((id) => ctx.plugins.isOff(id)).join('+')}`, `cli:${config(ctx).cliPath ?? ''}`].join('|')
}

function entry(ctx: Ctx): Entry {
  let e = entries.get(ctx)
  if (!e) {
    e = { cache: swr<EngineView[]>({ load: () => engineViews(ctx, true), ttlMs: (v) => (degraded(v) ? DEGRADED_TTL_MS : scaledMs(ctx, ctx.settings.get().providerCheckMinutes * 60_000)), timeoutMs: LOAD_TIMEOUT_MS }), fp: fingerprint(ctx), fpAt: Date.now(), online: new Map() }
    entries.set(ctx, e)
  }
  return e
}

/** Compare the fingerprint (at most every 2 s); a change refreshes the list in the background. The claude binary changing also drops its cached model probe. */
export function checkStartEngines(ctx: Ctx, force = false): void {
  const e = entries.get(ctx)
  if (!e || (!force && Date.now() - e.fpAt < 2000)) return
  e.fpAt = Date.now()
  const fp = fingerprint(ctx)
  if (fp === e.fp) return
  if (fp.split('|')[0] !== e.fp.split('|')[0]) forgetProbes() // Claude Code was updated: its model list may have changed
  e.fp = fp
  e.cache.invalidate()
}

/** Something that changes the answer happened: serve the old list as stale and refresh now. */
export function invalidateStartEngines(ctx: Ctx): void { entries.get(ctx)?.cache.invalidate() }

/** A start on Default runs what the owner set before Claude Code's own default, so its row names that one, and a project that runs another is listed with it. Read at each ask: it can change without the list changing. */
function asSet(ctx: Ctx, e: EngineView): EngineView {
  if (e.id !== 'claude-code') return e
  const agentId = ctx.agents.list().find((a) => a.isMain)?.id // the Bot that hosts the owner's sessions
  const own = e.models.find((m) => m.id === 'default')?.resolved, all = defaultModel(ctx, { agentId }) ?? own
  const runs = config(ctx).repos.filter((r) => !r.machineId).flatMap((r) => { const m = defaultModel(ctx, { agentId, repoId: r.id, cwd: r.path }) ?? own; return m && m !== all ? [[r.path, m] as const] : [] })
  return { ...e, ...(all ? { models: e.models.map((m) => (m.id === 'default' ? { ...m, resolved: all } : m)) } : {}), ...(runs.length ? { defaultIn: Object.fromEntries(runs) } : {}) }
}

export async function startEngines(ctx: Ctx): Promise<StartEnginesRes> {
  const e = entry(ctx)
  checkStartEngines(ctx)
  const r = await e.cache.get()
  return { engines: r.value.map((v) => asSet(ctx, v)), at: r.at, stale: r.stale }
}

/** Boot and a timer: warm the cache, keep it fresh, and listen for the events above. Returns the stop function. */
export function watchStartEngines(ctx: Ctx): () => void {
  const e = entry(ctx)
  const offs = [
    onEngineChange(() => invalidateStartEngines(ctx)),
    ctx.hub.subscribe((ch, p) => {
      if (ch === 'settings') checkStartEngines(ctx, true)
      else if (ch === 'machine') {
        const m = p as { machineId?: string; online?: boolean }
        if (!m.machineId || e.online.get(m.machineId) === !!m.online) return
        const first = !e.online.has(m.machineId)
        e.online.set(m.machineId, !!m.online)
        if (!first) invalidateStartEngines(ctx) // a computer came online or went offline (the first sighting is just a baseline)
      }
    }),
  ]
  // Unit tests build many servers: they must not spawn CLIs behind the test's back.
  if (process.env.NODE_TEST_CONTEXT !== undefined) return () => offs.forEach((f) => f())
  void e.cache.warm()
  const t = setInterval(() => { checkStartEngines(ctx); if (!backgroundPaused(ctx)) void e.cache.warm() }, TICK_MS) // a paused tick still notices a CLI change, it only skips the re-probe
  t.unref()
  return () => { clearInterval(t); offs.forEach((f) => f()) }
}

export function startEnginesRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/claude-code/start-engines', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const m = c.req.query('machineId')
    if (m && !isServerMachine(ctx, m)) {
      // A computer with a Tabs server of its own starts the session there (ownerstart.ts), so its own list is what a start will run.
      const peer = peerForMachine(ctx, m)
      if (peer) {
        const r = await relayJson(ctx, peer, 'GET', '/api/claude-code/start-engines', undefined, 15_000)
        const b = r.body as StartEnginesRes | null
        if (r.ok && b && Array.isArray(b.engines)) return c.json(b satisfies StartEnginesRes)
      } // not reachable: the daemon's own view below, rather than a hang
      // A computer driven through its daemon: one short probe per engine there, so there is nothing to cache.
      return c.json({ engines: await Promise.all(CODE_ENGINES.map((id) => engineView(ctx, id, true, false, m))), at: Date.now(), stale: false } satisfies StartEnginesRes)
    }
    return c.json(await startEngines(ctx))
  })
}
