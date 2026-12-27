// Every built-in through the lifecycle the real server runs, with the default THROWING scope handler: a plugin touching a
// safety key, ctx.approvals, ctx.bridge or ctx.vault without the right to would raise PluginScopeError here.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SLOT_IDS } from '@boathouse/protocol'
import { recover } from '../ctx.js'
import { ensureToken } from '../config.js'
import { createApp } from '../http.js'
import { log } from '../log.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { BUILTIN } from './builtin.js'
import { PluginScopeError } from './scope.js'

test('boot -> hooks -> Stop all -> stop with every built-in: no plugin scope violation', async () => {
  const errs: string[] = []
  const orig = log.error
  log.error = ((_c: string, m: string, f?: { extra?: unknown }) => { errs.push(`${m} ${String(f?.extra ?? '')}`) }) as typeof log.error // migrate/start/booted catch and log: a scope error would hide there
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const thrown: unknown[] = []
  const attempt = async (fn: () => unknown) => { try { await fn() } catch (e) { thrown.push(e) } }
  try {
    await recover(ctx) // migrate -> start -> booted
    const app = createApp(ctx, ensureToken(root)) // route registration for every plugin
    const main = ctx.agents.ensureMain()
    for (const p of ctx.plugins.list()) {
      await attempt(() => p.context?.(ctx, main, () => true))
      await attempt(() => p.index?.(ctx, main))
      await attempt(() => p.status?.(ctx))
      await attempt(() => Object.values(p.widgets ?? {}))
      await attempt(() => p.guide)
    }
    await attempt(() => ctx.plugins.catalog(main))
    await attempt(() => ctx.plugins.activeFor(main))
    for (const slot of SLOT_IDS) await attempt(() => ctx.slots.status(slot))
    await attempt(async () => assert.equal((await app.request('/api/plugins', { headers: { authorization: `Bearer ${ensureToken(root)}` } })).status, 200))

    // Stop all: the route halts every plugin (loop.interruptAll -> halt / threads.interruptAll), then registry.stop()
    const res = await app.request('/api/stop-all', { method: 'POST', headers: { authorization: `Bearer ${ensureToken(root)}` } })
    assert.equal(res.status, 200)
    ctx.plugins.stop()

    assert.deepEqual(thrown.map(String), [], 'no hook threw')
    assert.ok(!thrown.some((e) => e instanceof PluginScopeError))
    assert.deepEqual(errs.filter((e) => /PluginScopeError|^plugin [\w:-]+: |kernel-only|needs the .* capability|safety key/.test(e)), [], 'no scope violation logged during boot, Stop all or stop')
    // One throw ends that plugin's whole migrate: a guide over the skill size limit (docs/guide/BOATHOUSE.md) leaves Bots without most built-in skills.
    assert.deepEqual(errs.filter((e) => e.startsWith('[migrate]')), [], 'every migrate step ran')
    assert.ok(ctx.plugins.list().length >= BUILTIN.length)
  } finally { log.error = orig; cleanup() }
})

test('boot survives a throwing recovery step: logs it and still serves /health', async () => {
  const errs: string[] = []
  const orig = log.error
  log.error = ((_c: string, m: string, f?: { extra?: unknown }) => { errs.push(`${m} ${String(f?.extra ?? '')}`) }) as typeof log.error
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.approvals.recover = () => { throw new Error('disk full') }
    await recover(ctx)
    const res = await createApp(ctx, ensureToken(root)).request('/health')
    assert.equal(res.status, 200)
    assert.ok(errs.some((e) => /approvals.*disk full/.test(e)))
  } finally { log.error = orig; cleanup() }
})
