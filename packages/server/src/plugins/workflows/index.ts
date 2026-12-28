import path from 'node:path'
import type { Principal, WorkflowsView } from '@tabs/protocol'
import type { Context } from 'hono'
import { z } from 'zod'
import { denyCli, denyNonApp, denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { askCard, askHandlers, denyTool, makeHost, modeCard, modeGrants, onTurnDone, ownsThread, setModeGrant, stepMachine, stepSkip, stepWaives, workflowTools } from './agent.js'
import { Engine } from './engine.js'
import { Loader, MAX_SOURCE } from './loader.js'
import { migrateAuthoringSkill } from './skill.js'
import { rowsOf, makeStore } from './store.js'
import { relayRun, runsOf, servers, ALL, THIS } from './servers.js'
import { needAsked } from '../devices/alone.js'
import { deviceIdOf } from '../devices/index.js'
import { botTools, hooks } from './tools.js'
import { KINDS, setTrigger, tickTriggers, triggerHookRoutes, triggerViews } from './triggers.js'

interface State { engine: Engine; loader: Loader }
const states = new CtxWeakMap<State>()
const st = (ctx: Ctx): State => states.get(ctx) ?? (() => { throw new Error('Workflows are not started') })()
const on = (ctx: Ctx): boolean => ctx.settings.get().workflowsEnabled === true
/** `TABS_WORKFLOWS` moves the folder; the default sits in the data root. */
export const folderOf = (ctx: Ctx): string => process.env.TABS_WORKFLOWS || path.join(ctx.cfg.dataRoot, 'workflows')

const startIn = z.object({ workflow: z.string().min(1).max(64), version: z.string().max(64).optional(), input: z.unknown().optional(), key: z.string().min(1).max(200).optional() })
const signalIn = z.object({ name: z.string().min(1).max(100), value: z.unknown().optional() })
const addressIn = z.union([z.object({ runId: z.string().min(1), wait: z.string().min(1).max(100) }), z.object({ workflow: z.string().min(1).max(64), channel: z.string().min(1).max(64) })])
const sendIn = z.object({ address: addressIn, value: z.unknown().optional(), ttl: z.union([z.number(), z.string()]).optional() })
const signalAllIn = z.object({ channel: z.string().min(1).max(64), workflow: z.string().max(64).optional(), value: z.unknown().optional() })
const storeIn = z.object({ key: z.string().min(1).max(200), value: z.unknown() })
const sourceIn = z.object({ source: z.string().max(MAX_SOURCE) })
const answerIn = z.object({ name: z.string().min(1).max(100), choice: z.string().max(500).nullable(), reason: z.string().max(500).optional() })
const triggerIn = z.object({ kind: z.enum(KINDS as [string, ...string[]]).transform((k) => k as (typeof KINDS)[number]), on: z.boolean() })
const modeIn = z.object({ mode: z.enum(['ask', 'auto_accept_edits', 'full_access']) })

/** Full app clients only: a Bot has no route to these, so only the owner starts, answers or cancels runs. */
const own = (fn: (c: Context) => unknown) => async (c: Context) => denyNonApp(c) ?? c.json((await fn(c)) as object)
/** Definition files are code that runs (a check runs the top level): the home device only, not a phone and not the tabs command. */
const ownOnly = (fn: (c: Context) => unknown) => async (c: Context) => denyNonOwner(c) ?? c.json((await fn(c)) as object)
const id = (c: Context): string => c.req.param('id') ?? ''
const body = async (c: Context): Promise<unknown> => c.req.json().catch(() => ({}))

function view(ctx: Ctx): WorkflowsView {
  const { engine, loader } = st(ctx)
  const runs = engine.list()
  return { enabled: on(ctx), folder: loader.dir, definitions: loader.definitions((n, v) => runs.filter((r) => r.workflow === n && r.version === v).length), errors: loader.errors(), modes: modeGrants(ctx) }
}

/** Follows the Labs flag: on loads the folder and watches it, off stops watching and pauses every run. */
async function sync(ctx: Ctx): Promise<void> {
  const { engine, loader } = st(ctx)
  if (on(ctx)) { await loader.scan(); loader.watch(); await engine.tick() } else { loader.unwatch(); await engine.tick() }
}

const plugin: PluginManifest = {
  id: 'workflows',
  name: 'Workflows',
  icon: 'list',
  version: '1.0.0',
  description: 'Durable TypeScript workflows (Labs): journaled steps that replay after a restart',
  tools: [...workflowTools, ...botTools],
  hot: workflowTools.map((t) => t.name), // offered only in a workflow step's own thread (`when`)
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  capabilities: ['host_shell'], // reads Your computers to check a step's environment
  collections: ['workflow_runs', 'workflow_journal', 'workflow_store', 'workflow_signals', 'workflow_triggers'],
  widgets: { 'workflows.ask': askCard, 'workflows.mode': modeCard },
  // A linked server (a `code` link) reaches runs and their answers, nothing else; the routes below refuse it while Workflows are off and never let it start a run.
  principalScopes: { code: ['/api/workflows/runs'] },
  ownsSession: (ctx, sid) => ownsThread(ctx, sid),
  denyTool: (ctx, t, def) => denyTool(ctx, t.mSessionId, def, t.agent.id),
  sessionSkip: (ctx, t) => stepSkip(ctx, t.mSessionId),
  waiveCard: (ctx, t, def, input) => stepWaives(ctx, t.mSessionId, t.agent.id, def.name, input),
  pinMachine: (ctx, sid) => stepMachine(ctx, sid),
  turnDone: onTurnDone,
  halt: (ctx) => { const { engine } = st(ctx); for (const r of engine.list()) if (r.status === 'running' || r.status === 'waiting' || r.status === 'sleeping') engine.cancel(r.id, 'Everything was stopped'); return 0 },
  start(ctx) {
    const loader = new Loader(folderOf(ctx))
    const engine = new Engine(ctx, makeHost(ctx), loader, () => on(ctx))
    states.set(ctx, { engine, loader })
    for (const sid of engine.openThreads()) ctx.loop.foldResults(sid)
    hooks.engine = (c) => st(c).engine
    askHandlers.answer = (c, d, choice) => { st(c).engine.answer(d.runId, d.name, choice); return choice === null ? 'You withdrew the question' : `You answered: ${choice}` }
    loader.onChange = () => { void engine.tick() }
    migrateAuthoringSkill(ctx)
    void sync(ctx)
    const off = ctx.hub.subscribe((ch) => { if (ch === 'settings') void sync(ctx) })
    let polling = false // a slow issue list must not be read twice at once
    const timer = setInterval(() => { if (!on(ctx)) return; void engine.tick(); if (!polling) { polling = true; void tickTriggers(ctx, engine, loader).finally(() => { polling = false }) } }, 5000)
    timer.unref()
    return () => { clearInterval(timer); off(); loader.unwatch() }
  },
  publicRoutes: (app, ctx) => triggerHookRoutes(app, ctx, () => { const s = states.get(ctx); return s && { engine: s.engine, defs: s.loader } }),
  routes(app, ctx) {
    // Switching a trigger on lets something start runs unasked, and the list carries the webhook secret: the owner's own, on this computer.
    const triggers = () => triggerViews(ctx, st(ctx).loader, st(ctx).loader.definitions(() => 0).map((d) => d.name))
    app.get('/api/workflows/triggers', ownOnly((c) => { const no = denyCli(c); if (no) throw new HttpError(403, 'The tabs command cannot read triggers.'); return triggers() }))
    app.put('/api/workflows/triggers/:workflow', async (c) => {
      const no = denyNonOwner(c, 'Only this computer\'s owner switches triggers.') ?? denyCli(c)
      if (no) return no
      const b = triggerIn.parse(await body(c))
      setTrigger(ctx, st(ctx).loader, c.req.param('workflow') ?? '', b.kind, b.on)
      return c.json(triggers())
    })
    app.get('/api/workflows', own(() => view(ctx)))
    app.post('/api/workflows/reload', own(async () => { await st(ctx).loader.scan(); return view(ctx) }))
    // A linked server's token reaches runs only while Workflows are on here, and may never start one or change a mode.
    const linked = (c: Context): boolean => !!(c.get('principal') as { scope?: string } | undefined)?.scope
    const guardLinked = (c: Context): void => { if (linked(c) && !on(ctx)) throw new HttpError(403, 'Workflows are off on this computer.') }
    const server = (c: Context): string => c.req.query('server') || THIS
    const here = (c: Context) => () => {
      const status = c.req.query('status'), name = c.req.query('workflow')
      return st(ctx).engine.list().filter((r) => (!status || r.status === status) && (!name || r.workflow === name)).reverse().slice(0, 200)
    }
    app.get('/api/workflows/servers', own(() => servers(ctx)))
    const mayAsk = (c: Context): void => needAsked(ctx, deviceIdOf(c.get('principal') as Principal | undefined)) // also a phone's: the link does not know it from the owner
    app.get('/api/workflows/runs', own(async (c) => {
      guardLinked(c)
      const s = server(c)
      if (s === THIS || linked(c)) return here(c)() // a linked server asks about this one only: no hop through us to a third
      try { mayAsk(c) } catch (e) { if (s !== ALL) throw e; return here(c)() }
      const q = new URLSearchParams(); for (const k of ['status', 'workflow']) { const v = c.req.query(k); if (v) q.set(k, v) }
      const merged = await runsOf(ctx, s, here(c), `/api/workflows/runs${q.size ? `?${q}` : ''}`)
      return merged.runs
    }))
    const peerOf = (c: Context): string | undefined => { const s = server(c); if (s === THIS || s === ALL || linked(c)) return undefined; mayAsk(c); return s }
    // Starting spends models and may run with a step grant, so it is the owner's own act: not a phone, a linked computer or a Bot's shell.
    app.post('/api/workflows/runs', async (c) => {
      const no = denyNonOwner(c, 'Only this computer\'s owner starts a workflow.') ?? denyCli(c)
      if (no) return no
      const b = startIn.parse(await body(c))
      return c.json(st(ctx).engine.start(b.workflow, b.input, { ...(b.version ? { version: b.version } : {}), ...(b.key ? { key: b.key } : {}) }))
    })
    app.get('/api/workflows/runs/:id', own((c) => { guardLinked(c); const p = peerOf(c); return p ? relayRun(ctx, p, 'GET', `/api/workflows/runs/${encodeURIComponent(id(c))}`) : st(ctx).engine.view(id(c)) }))
    app.post('/api/workflows/runs/:id/cancel', own((c) => { guardLinked(c); const p = peerOf(c); return p ? relayRun(ctx, p, 'POST', `/api/workflows/runs/${encodeURIComponent(id(c))}/cancel`, {}) : st(ctx).engine.cancel(id(c), 'You cancelled the run') }))
    app.post('/api/workflows/runs/:id/resume', own((c) => { guardLinked(c); const p = peerOf(c); return p ? relayRun(ctx, p, 'POST', `/api/workflows/runs/${encodeURIComponent(id(c))}/resume`, {}) : st(ctx).engine.resume(id(c)) }))
    app.post('/api/workflows/runs/:id/signal', own(async (c) => { const b = signalIn.parse(await body(c)); return st(ctx).engine.signal(id(c), b.name, b.value) }))
    app.post('/api/workflows/signal', own(async (c) => { const b = sendIn.parse(await body(c)); return { result: st(ctx).engine.send(b.address, b.value, { ttl: b.ttl }) } }))
    app.post('/api/workflows/signal-all', own(async (c) => { const b = signalAllIn.parse(await body(c)); return { woke: st(ctx).engine.signalAll({ channel: b.channel, ...(b.workflow ? { workflow: b.workflow } : {}) }, b.value) } }))
    app.get('/api/workflows/signals', own(() => st(ctx).engine.buffered()))
    app.get('/api/workflows/store', own((c) => {
      const key = c.req.query('key')
      if (key !== undefined) { const r = makeStore(ctx).get(key); if (r._tag === 'None') throw new HttpError(404, 'No such key'); return { key, value: r.value } }
      return rowsOf(ctx, c.req.query('prefix') ?? '')
    }))
    app.post('/api/workflows/store', own(async (c) => { const b = storeIn.parse(await body(c)); makeStore(ctx).set(b.key, b.value); return { ok: true } }))
    app.delete('/api/workflows/store', own((c) => ({ deleted: makeStore(ctx).delete(c.req.query('key') ?? '') })))
    // The Definitions editor (P84). Checking runs the file's top level, so every one of these needs the Labs flag on.
    const files = (c: Context) => { if (!on(ctx)) throw new HttpError(409, 'Workflows are off. Turn them on in Settings > Labs.'); return { loader: st(ctx).loader, file: c.req.param('file') ?? '' } }
    app.get('/api/workflows/files', ownOnly((c) => { files(c); return { folder: st(ctx).loader.dir, files: st(ctx).loader.list() } }))
    app.get('/api/workflows/files/:file', ownOnly((c) => { const f = files(c); return { file: f.file, source: f.loader.read(f.file) } }))
    app.post('/api/workflows/files/:file/check', ownOnly(async (c) => { const f = files(c); return f.loader.validate(f.file, sourceIn.parse(await body(c)).source) }))
    app.put('/api/workflows/files/:file', ownOnly(async (c) => { const f = files(c); return f.loader.save(f.file, sourceIn.parse(await body(c)).source) }))
    app.delete('/api/workflows/files/:file', ownOnly(async (c) => { const f = files(c); await f.loader.remove(f.file); return { ok: true } }))
    app.post('/api/workflows/runs/:id/answer', own(async (c) => { guardLinked(c); const b = answerIn.parse(await body(c)); const p = peerOf(c); return p ? relayRun(ctx, p, 'POST', `/api/workflows/runs/${encodeURIComponent(id(c))}/answer`, b) : st(ctx).engine.answer(id(c), b.name, b.choice, b.reason) }))
    // What agent steps may do without asking (C9): set in the app, per workflow, by the owner. A linked server and a Bot have no way here.
    app.put('/api/workflows/modes/:workflow', async (c) => { const no = denyNonOwner(c, 'Only this computer\'s owner sets a step mode.'); if (no) return no; setModeGrant(ctx, c.req.param('workflow') ?? '', modeIn.parse(await body(c)).mode); return c.json({ modes: modeGrants(ctx) }) })
  },
}
export default plugin
