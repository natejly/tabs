import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../ctx.js'
import { CtxWeakMap, rawCtx } from '../rawctx.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { runOwnerTool } from '../toolpipeline.js'
import { startJobs } from './jobs.js'
import { scopeCtx } from './scope.js'
import type { PluginManifest } from './types.js'

const shared = new CtxWeakMap<string>()

function spy() {
  const seen: Record<string, Ctx> = {}
  const rec = (k: string) => (c: Ctx) => void (seen[k] = c)
  let jobRan!: () => void
  const jobDone = new Promise<void>((r) => (jobRan = r))
  const m = {
    id: 'spy', name: 'Spy', description: 'd', version: '1', hot: false, defaultEnabled: false, outbound: [],
    tools: [{ name: 'spy_tool', description: 'd', input_schema: { type: 'object', properties: {} }, run: async (_i: unknown, tc: { ctx: Ctx }) => { seen.tool = tc.ctx; return 'ok' } }],
    halt: () => 0,
    status: (c: Ctx) => { rec('status')(c); return { state: 'ready' } },
    bundle: (c: Ctx) => { rec('bundle')(c); return {} },
    start: (c: Ctx) => { rec('start')(c); shared.set(c, 'from-start'); return () => {} },
    purgeSource: async (c: Ctx) => { rec('purgeSource')(c); return 0 },
    threads: { owns: (c: Ctx) => { rec('owns')(c); return false }, send: async () => ({}), interrupt: () => false },
    inbox: { reconcile: (c: Ctx) => { rec('reconcile')(c); return [] } },
    jobs: [{ id: 'j', every: 5, run: async (c: Ctx) => { rec('job')(c); jobRan() } }],
    holdResume: (c: Ctx) => { rec('holdResume')(c); return false },
    turnRoute: (c: Ctx) => { rec('turnRoute')(c); return undefined },
    scrubToolResult: (c: Ctx, _a: unknown, _n: string, text: string) => { rec('scrub')(c); return text + '!' },
    context: (c: Ctx) => { rec('context')(c); return undefined },
  } as unknown as PluginManifest
  return { m, seen, jobDone }
}

test('scoped ctx members are identity-stable, read live, and writes land on raw', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const m = { id: 'x', capabilities: ['vault:resolve'] } as unknown as PluginManifest
    const s = scopeCtx(ctx, m)
    assert.equal(s.store, s.store)
    assert.equal(s.settings, s.settings)
    assert.equal(s.settings.get, s.settings.get)
    assert.equal(s.agents, s.agents)
    assert.equal(scopeCtx(ctx, m), scopeCtx(s, m))
    const fresh = {} as Ctx['vault']
    ;(ctx as { vault: unknown }).vault = undefined
    assert.equal(s.vault, undefined)
    ;(ctx as { vault: unknown }).vault = fresh
    assert.equal(s.vault, fresh, 'live re-read after raw reassignment')
    const other = {} as Ctx['vault']
    ;(s as { vault: unknown }).vault = other
    assert.equal(ctx.vault, other)
    assert.equal(s.vault, other)
  } finally { cleanup() }
})

test('registry hands every ctx-taking hook the plugin-scoped ctx', async () => {
  const { m, seen, jobDone } = spy()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [m])
  try {
    const v = ctx.plugins.get('spy')!
    assert.equal(v, ctx.plugins.get('spy'))
    assert.equal(ctx.plugins.view(v), v)
    assert.equal(ctx.plugins.view(m), v)
    assert.ok(ctx.plugins.list().includes(v))
    assert.equal(v.tools, m.tools)
    const want = scopeCtx(ctx, m)
    assert.notEqual(want, ctx)

    ctx.plugins.status(m)
    ctx.plugins.enableForAll(m)
    ctx.plugins.threadDriver('nope')
    await ctx.plugins.purgeSource('zzz')
    ctx.plugins.start()
    const keep = setInterval(() => {}, 1000)
    await jobDone
    clearInterval(keep)
    v.inbox!.reconcile!(ctx)
    v.holdResume!(ctx, {} as never, {} as never)
    v.turnRoute!(ctx, {} as never)
    assert.equal(v.scrubToolResult!(ctx, {} as never, 't', 'a'), 'a!', 'return values pass through')
    v.context!(ctx, {} as never, () => false)

    const t = { agent: ctx.agents.ensureMain(), tAgentId: ctx.agents.ensureMain().id, tSessionId: 's', mSessionId: 's' }
    assert.equal(await runOwnerTool(ctx, { t: t as never, plugin: 'spy', tool: 'spy_tool', input: {} }), 'ok')

    for (const k of ['status', 'bundle', 'start', 'purgeSource', 'owns', 'job', 'reconcile', 'holdResume', 'turnRoute', 'scrub', 'context', 'tool']) {
      assert.equal(seen[k], want, `${k} got the scoped ctx`)
      assert.notEqual(seen[k], ctx)
      assert.equal(rawCtx(seen[k]!), ctx)
    }
    assert.equal(shared.get(ctx), 'from-start', 'state set via the scoped ctx is visible from raw')
  } finally { cleanup() }
})

test('view wrappers only swap the registry ctx; other args and this are untouched', () => {
  const { m } = spy()
  let self: unknown
  const args: unknown[][] = []
  Object.assign(m, { holdResume(this: unknown, ...a: unknown[]) { self = this; args.push(a); return true } })
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [m])
  try {
    const v = ctx.plugins.get('spy')!
    const w1 = v.holdResume
    const other = { x: 1 }
    assert.equal(v.holdResume!(ctx, other as never, 'p' as never), true)
    assert.equal(self, m, 'this is the original manifest')
    assert.equal(args[0]![0], scopeCtx(ctx, m))
    assert.equal(args[0]![1], other)
    assert.equal(args[0]![2], 'p')
    assert.equal(v.holdResume, w1, 'wrapper identity stable')
    Object.assign(m, { holdResume: () => false })
    assert.notEqual(v.holdResume, w1, 'reassigned hook is picked up')
    assert.equal(v.holdResume!(ctx, {} as never, {} as never), false)
  } finally { cleanup() }
})

test('an injected handler observes instead of throwing: approvals read returns the real object, safety write applies', () => {
  const warns: string[] = []
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = scopeCtx(ctx, { id: 'w' } as PluginManifest, (_p, k) => void warns.push(k))
    assert.equal(s.approvals, ctx.approvals)
    assert.doesNotThrow(() => s.settings.put({ trustedDomains: ['a.com'] }, 'owner'))
    assert.deepEqual(ctx.settings.get().trustedDomains, ['a.com'])
    assert.equal(s.approvals, ctx.approvals)
    assert.deepEqual(warns.filter((k) => k === 'approvals').length, 2, 'warn fn called per read (dedupe lives in defaultWarn)')
  } finally { cleanup() }
})

test('startJobs on a view still runs jobs (array cache)', async () => {
  const { m, seen, jobDone } = spy()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [m])
  try {
    const stop = startJobs(ctx, [ctx.plugins.get('spy')!])
    const keep = setInterval(() => {}, 1000)
    await jobDone
    clearInterval(keep)
    stop()
    assert.equal(seen.job, scopeCtx(ctx, m))
    assert.equal(ctx.plugins.get('spy')!.jobs, ctx.plugins.get('spy')!.jobs)
  } finally { cleanup() }
})

test('scopeCtx: agents.setMode and grantTool are guarded like agents.update', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const seen: string[] = []
    const s = scopeCtx(ctx, { id: 'x', name: 'X', description: 'd', version: '1' } as unknown as PluginManifest, (_p, k) => void seen.push(k))
    const id = ctx.agents.ensureMain().id
    s.agents.grantTool(id, 'x')
    s.agents.setMode(id, 'send_email', 'always')
    assert.deepEqual(seen, ['agents.allowTools', 'agents.approvalModes'])
  } finally { cleanup() }
})
