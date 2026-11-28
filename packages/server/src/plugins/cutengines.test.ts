import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recover } from '../ctx.js'
import { kvSet } from '../db.js'
import { FakeClaude, makeCtx, text } from '../testutil.js'
import { defaultEngine } from './claude-code/engines.js'

const GONE = ['opencode', 'cursor-engine', 'acp-engine', 'voice']

/** A Bot saved before the cut: written straight to the row, because Agents.update rejects the removed ids. */
const stale = (ctx: ReturnType<typeof makeCtx>['ctx'], codingEngine?: string) => {
  const main = ctx.agents.ensureMain()
  const raw = ctx.db.prepare('SELECT data FROM agents WHERE id = ?').get(main.id) as { data: string }
  const row = JSON.parse(raw.data) as { plugins: string[]; codingEngine?: string }
  row.plugins = [...row.plugins, ...GONE]
  if (codingEngine) row.codingEngine = codingEngine
  ctx.db.prepare('UPDATE agents SET data = ? WHERE id = ?').run(JSON.stringify(row), main.id)
  return main.id
}

test('boot strips opencode, cursor-engine, acp-engine and voice, a second boot is a no-op, and the turn has no errors', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('ok')]]))
  try {
    const id = stale(ctx)
    for (const g of GONE) assert.throws(() => ctx.agents.update(id, { plugins: ctx.agents.get(id)!.plugins!.filter((p) => !GONE.includes(p) || p === g) }), new RegExp(`Unknown plugin "${g}"`))
    await recover(ctx)
    const once = ctx.agents.get(id)!.plugins!
    assert.ok(GONE.every((g) => !once.includes(g)) && once.includes('memory') && once.includes('codex-cli'))
    ctx.agents.update(id, { plugins: once }) // a toggle now saves
    await recover(ctx)
    assert.deepEqual(ctx.agents.get(id)!.plugins, once)
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'hi' })
    await ctx.loop.idle(id)
    assert.deepEqual(ctx.tx.page(id).flatMap((e) => (e.body.kind === 'error' ? [e.body.kind] : [])), [])
  } finally { cleanup() }
})

test('a Bot whose coding engine was a removed one migrates to unset; a current one is kept', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const id = stale(ctx, 'opencode')
    assert.equal(ctx.agents.get(id)!.codingEngine, 'opencode' as never)
    await recover(ctx)
    assert.equal(ctx.agents.get(id)!.codingEngine, undefined)
    ctx.agents.update(id, { codingEngine: 'codex' })
    await recover(ctx)
    assert.equal(ctx.agents.get(id)!.codingEngine, 'codex')
  } finally { cleanup() }
})

test('the default engine reads the old opencode:config row as a fallback and ignores removed engines', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.equal(defaultEngine(ctx), undefined)
    kvSet(ctx.db, 'opencode:config', JSON.stringify({ defaultEngine: 'opencode', botModels: true }))
    assert.equal(defaultEngine(ctx), undefined)
    kvSet(ctx.db, 'opencode:config', JSON.stringify({ defaultEngine: 'codex' }))
    assert.equal(defaultEngine(ctx), 'codex')
    kvSet(ctx.db, 'claude-code:default-engine', JSON.stringify('claude-code')) // the new key wins
    assert.equal(defaultEngine(ctx), 'claude-code')
  } finally { cleanup() }
})
