import path from 'node:path'
import type { WorkflowsView } from '@boathouse/protocol'
import type { Context } from 'hono'
import { z } from 'zod'
import { denyNonApp } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { askCard, askHandlers, denyTool, makeHost, onTurnDone, ownsThread, workflowTools } from './agent.js'
import { Engine } from './engine.js'
import { Loader } from './loader.js'
import { rowsOf, makeStore } from './store.js'
import { botTools, hooks } from './tools.js'

interface State { engine: Engine; loader: Loader }
const states = new CtxWeakMap<State>()
const st = (ctx: Ctx): State => states.get(ctx) ?? (() => { throw new Error('Workflows are not started') })()
const on = (ctx: Ctx): boolean => ctx.settings.get().workflowsEnabled === true
/** `BOATHOUSE_WORKFLOWS` moves the folder; the default sits in the data root. */
export const folderOf = (ctx: Ctx): string => process.env.BOATHOUSE_WORKFLOWS || path.join(ctx.cfg.dataRoot, 'workflows')

const startIn = z.object({ workflow: z.string().min(1).max(64), version: z.string().max(64).optional(), input: z.unknown().optional() })
const signalIn = z.object({ name: z.string().min(1).max(100), value: z.unknown().optional() })
const addressIn = z.union([z.object({ runId: z.string().min(1), wait: z.string().min(1).max(100) }), z.object({ workflow: z.string().min(1).max(64), channel: z.string().min(1).max(64) })])
const sendIn = z.object({ address: addressIn, value: z.unknown().optional(), ttl: z.union([z.number(), z.string()]).optional() })
const signalAllIn = z.object({ channel: z.string().min(1).max(64), workflow: z.string().max(64).optional(), value: z.unknown().optional() })
const storeIn = z.object({ key: z.string().min(1).max(200), value: z.unknown() })
const answerIn = z.object({ name: z.string().min(1).max(100), choice: z.string().max(500).nullable() })

/** Full app clients only: a Bot has no route to these, so only the owner starts, answers or cancels runs. */
const own = (fn: (c: Context) => unknown) => async (c: Context) => denyNonApp(c) ?? c.json((await fn(c)) as object)
const id = (c: Context): string => c.req.param('id') ?? ''
const body = async (c: Context): Promise<unknown> => c.req.json().catch(() => ({}))

function view(ctx: Ctx): WorkflowsView {
  const { engine, loader } = st(ctx)
  const runs = engine.list()
  return { enabled: on(ctx), folder: loader.dir, definitions: loader.definitions((n, v) => runs.filter((r) => r.workflow === n && r.version === v).length), errors: loader.errors() }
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
  collections: ['workflow_runs', 'workflow_journal', 'workflow_store', 'workflow_signals'],
  widgets: { 'workflows.ask': askCard },
  ownsSession: (ctx, sid) => ownsThread(ctx, sid),
  denyTool: (ctx, t, def) => denyTool(ctx, t.mSessionId, def, t.agent.id),
  turnDone: onTurnDone,
  halt: (ctx) => { const { engine } = st(ctx); for (const r of engine.list()) if (r.status === 'running' || r.status === 'waiting' || r.status === 'sleeping') engine.cancel(r.id, 'Everything was stopped'); return 0 },
  start(ctx) {
    const loader = new Loader(folderOf(ctx))
    const engine = new Engine(ctx, makeHost(ctx), loader, () => on(ctx))
    states.set(ctx, { engine, loader })
    hooks.engine = (c) => st(c).engine
    askHandlers.answer = (c, d, choice) => { st(c).engine.answer(d.runId, d.name, choice); return choice === null ? 'You withdrew the question' : `You answered: ${choice}` }
    loader.onChange = () => { void engine.tick() }
    void sync(ctx)
    const off = ctx.hub.subscribe((ch) => { if (ch === 'settings') void sync(ctx) })
    const timer = setInterval(() => { if (on(ctx)) void engine.tick() }, 5000)
    timer.unref()
    return () => { clearInterval(timer); off(); loader.unwatch() }
  },
  routes(app, ctx) {
    app.get('/api/workflows', own(() => view(ctx)))
    app.post('/api/workflows/reload', own(async () => { await st(ctx).loader.scan(); return view(ctx) }))
    app.get('/api/workflows/runs', own((c) => {
      const status = c.req.query('status'), name = c.req.query('workflow')
      return st(ctx).engine.list().filter((r) => (!status || r.status === status) && (!name || r.workflow === name)).reverse().slice(0, 200)
    }))
    app.post('/api/workflows/runs', async (c) => { const d = denyNonApp(c); if (d) return d; const b = startIn.parse(await body(c)); return c.json(st(ctx).engine.start(b.workflow, b.input, { version: b.version }), 201) })
    app.get('/api/workflows/runs/:id', own((c) => st(ctx).engine.view(id(c))))
    app.post('/api/workflows/runs/:id/cancel', own((c) => st(ctx).engine.cancel(id(c), 'You cancelled the run')))
    app.post('/api/workflows/runs/:id/resume', own((c) => st(ctx).engine.resume(id(c))))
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
    app.post('/api/workflows/runs/:id/answer', own(async (c) => { const b = answerIn.parse(await body(c)); return st(ctx).engine.answer(id(c), b.name, b.choice) }))
  },
}
export default plugin
