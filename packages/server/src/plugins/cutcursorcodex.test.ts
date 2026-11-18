import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TurnRequest } from '../claude.js'
import { recover } from '../ctx.js'
import { FakeClaude, makeCtx, text } from '../testutil.js'

const names = (req: TurnRequest) => req.tools.map((t) => (t as { name: string }).name)

/** A Bot saved before the cut: written straight to the collection, because Agents.update now rejects the removed ids. */
const stale = (ctx: ReturnType<typeof makeCtx>['ctx']) => {
  const main = ctx.agents.ensureMain()
  const raw = ctx.db.prepare('SELECT id, data FROM agents WHERE id = ?').get(main.id) as { id: string; data: string } | undefined
  assert.ok(raw, 'agents table row')
  const row = JSON.parse(raw.data) as { plugins: string[] }
  row.plugins = [...row.plugins, 'cursor', 'codex']
  ctx.db.prepare('UPDATE agents SET data = ? WHERE id = ?').run(JSON.stringify(row), main.id)
  return main.id
}

test('a Bot that still lists cursor and codex starts a turn cleanly and is not offered their tools', async () => {
  const claude = new FakeClaude([[text('ok')], [text('ok again')]])
  const { ctx, cleanup } = makeCtx(claude)
  const noise: string[] = []
  const saved = { warn: console.warn, error: console.error }
  console.warn = (...a) => void noise.push(a.join(' '))
  console.error = (...a) => void noise.push(a.join(' '))
  try {
    const id = stale(ctx)
    const bot = ctx.agents.get(id)!
    assert.ok(bot.plugins!.includes('cursor') && bot.plugins!.includes('codex'))
    for (const p of ['cursor', 'codex']) assert.equal(ctx.plugins.get(p), undefined, p)
    assert.ok(!ctx.plugins.needsConnect(bot).some((n) => /cursor|codex/i.test(n)))
    assert.ok(!ctx.plugins.catalog(bot).some((p) => p.id === 'cursor' || p.id === 'codex'))
    for (const [i, mid] of ['m1', 'm2'].entries()) {
      await ctx.loop.sendPrompt({ agentId: id, messageId: mid, text: 'run the tests in my repo' })
      await ctx.loop.idle(id)
      const tools = names(claude.calls[i]!)
      assert.ok(tools.length > 0)
      assert.ok(!tools.some((t) => t === 'cursor_run' || t === 'codex_run'), tools.join())
    }
    const bad = ctx.tx.page(id).flatMap((e) => (e.body.kind === 'notice' || e.body.kind === 'error' ? [e.body.kind] : []))
    assert.deepEqual(bad, [])
    assert.deepEqual(noise.filter((l) => /cursor|codex/i.test(l)), [])
  } finally { Object.assign(console, saved); cleanup() }
})

test('boot strips cursor and codex from stored plugin lists, and a second boot changes nothing', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const id = stale(ctx)
    assert.throws(() => ctx.agents.update(id, { plugins: ctx.agents.get(id)!.plugins }), /Unknown plugin "cursor"/) // the failure the migration prevents
    await recover(ctx)
    const once = ctx.agents.get(id)!.plugins!
    assert.ok(!once.includes('cursor') && !once.includes('codex'))
    assert.ok(once.includes('memory'), 'other plugins kept')
    ctx.agents.update(id, { plugins: once }) // a toggle now saves
    await recover(ctx)
    assert.deepEqual(ctx.agents.get(id)!.plugins, once)
  } finally { cleanup() }
})

test('the Codex engine plugin is `codex-cli`, so the removed `codex` id stays unknown and boot strips only it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.ok(ctx.plugins.get('codex-cli'), 'the Codex engine plugin exists under its own id')
    assert.equal(ctx.plugins.get('codex'), undefined, 'the removed id is still not a plugin (reusing it would let the boot cleanup delete the engine from Bots)')
    const id = stale(ctx)
    assert.ok(ctx.agents.get(id)!.plugins!.includes('codex-cli'), 'Bots get the new plugin by default')
    await recover(ctx)
    const after = ctx.agents.get(id)!.plugins!
    assert.ok(!after.includes('codex') && after.includes('codex-cli'))
  } finally { cleanup() }
})
