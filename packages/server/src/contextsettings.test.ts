import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONTEXT_LIMITS, CONTEXT_PRESETS, DEFAULT_CONTEXT, DEFAULT_SETTINGS } from '@grokbot/protocol'
import { createApp } from './http.js'
import { kvSet } from './db.js'
import { mem } from './plugins/memory/optmem.js'
import { createFile } from './plugins/files/tools.js'
import { FakeClaude, makeCtx, text } from './testutil.js'
import { CLEAR_TOOL_USES } from './claude.js'

const mk = () => makeCtx(new FakeClaude([]))
const call = (app: ReturnType<typeof createApp>, method: string, url: string, body?: unknown) =>
  app.request(url, { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })

test('Balanced preset is today\'s behaviour and the default', () => {
  const { ctx, cleanup } = mk()
  const { context, loop } = ctx.settings.get()
  assert.deepEqual(context, DEFAULT_CONTEXT)
  assert.deepEqual(ctx.settings.contextFor(), CONTEXT_PRESETS.balanced)
  assert.equal(loop.toolSearch, 'auto')
  assert.deepEqual(DEFAULT_SETTINGS.context, DEFAULT_CONTEXT)
  cleanup()
})

test('server validates every field against its min/max, and unknown keys', () => {
  const { ctx, cleanup } = mk()
  for (const [k, [lo, hi]] of Object.entries(CONTEXT_LIMITS)) {
    const put = (v: number) => (k === 'spillChars' ? ctx.settings.put({ loop: { spillChars: v } }) : ctx.settings.put({ context: { [k]: v } }))
    assert.throws(() => put(lo - 1))
    assert.throws(() => put(hi + 1))
    put(lo); put(hi)
  }
  assert.throws(() => ctx.settings.put({ context: { nope: 1 } }))
  assert.throws(() => ctx.settings.put({ context: { ownWakeLines: 1.5 } }))
  assert.throws(() => ctx.settings.put({ loop: { toolSearch: 'sometimes' } }))
  cleanup()
})

test('legacy toolSearch "on" reads as "native"', () => {
  const { ctx, cleanup } = mk()
  kvSet(ctx.db, 'settings', JSON.stringify({ loop: { toolSearch: 'on' } }))
  assert.equal(ctx.settings.get().loop.toolSearch, 'native')
  cleanup()
})

test('per-Bot overrides win over global, are validated over HTTP, and clear with {}', async () => {
  const { ctx, cleanup } = mk()
  const app = createApp(ctx, 'tok')
  const id = ctx.agents.ensureMain().id
  ctx.settings.put({ context: { ownWakeLines: 50 } })
  assert.equal((await call(app, 'PATCH', `/api/agents/${id}`, { context: { ownWakeLines: 12, toolSearch: 'local' } })).status, 200)
  const r = ctx.settings.contextFor(ctx.agents.get(id))
  assert.equal(r.ownWakeLines, 12)
  assert.equal(r.toolSearch, 'local')
  assert.equal(r.sharedWakeLines, 24)
  assert.notEqual((await call(app, 'PATCH', `/api/agents/${id}`, { context: { ownWakeLines: 1 } })).status, 200)
  assert.notEqual((await call(app, 'PATCH', `/api/agents/${id}`, { context: { bogus: 1 } })).status, 200)
  await call(app, 'PATCH', `/api/agents/${id}`, { context: {} })
  assert.equal(ctx.settings.contextFor(ctx.agents.get(id)).ownWakeLines, 50)
  cleanup()
})

test('wake lines and files budget follow the settings', () => {
  const { ctx, cleanup } = mk()
  const id = ctx.agents.ensureMain().id
  for (let i = 0; i < 60; i++) mem(ctx).append(id, `fact ${i}`, undefined, 0)
  const lines = () => mem(ctx).wake(id, false, ctx.settings.contextFor(ctx.agents.get(id)).ownWakeLines).split('\n').length - 1
  assert.equal(lines(), 60)
  ctx.agents.update(id, { context: { ownWakeLines: 8 } })
  assert.ok(lines() <= 8)
  createFile(ctx, id, 'notes.md', 'x'.repeat(4000), 'owner')
  const sys = () => JSON.stringify(ctx.agents.get(id) && ctx.plugins.list().find((m) => m.id === 'files')!.context!(ctx, ctx.agents.get(id)!, () => true))
  assert.match(sys(), /=== notes.md/)
  ctx.agents.update(id, { context: { filesInlineTokens: 0 } })
  assert.doesNotMatch(sys(), /=== notes.md/)
  cleanup()
})

test('preview endpoint reports the breakdown under unsaved settings', async () => {
  const { ctx, cleanup } = mk()
  const app = createApp(ctx, 'tok')
  const id = ctx.agents.ensureMain().id
  for (let i = 0; i < 90; i++) mem(ctx).append(id, `a longer fact about the owner number ${i}`, undefined, 0)
  const tok = async (c: unknown) => ((await (await call(app, 'POST', `/api/agents/${id}/context/preview`, c)).json()) as { breakdown: { label: string; tokens: number }[] }).breakdown.find((b) => b.label === 'Memory')!.tokens
  const full = await tok({ ownWakeLines: 96 }), lean = await tok({ ownWakeLines: 8 })
  assert.ok(lean < full, `${lean} < ${full}`)
  assert.equal((await call(app, 'POST', `/api/agents/${id}/context/preview`, { ownWakeLines: 1 })).status >= 400, true)
  assert.equal(ctx.agents.get(id)!.context, undefined) // nothing saved
  cleanup()
})

test('context-editing and compaction settings reach each model call; Bot override wins', async () => {
  const claude = new FakeClaude([[text('a')], [text('b')]])
  const { ctx, cleanup } = makeCtx(claude)
  const id = ctx.agents.ensureMain().id
  ctx.settings.put({ context: { clearTrigger: 50_000, clearKeep: 2, clearAtLeast: 5000 } })
  await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'x' }); await ctx.loop.idle(id)
  assert.deepEqual(claude.calls[0]!.clear, { trigger: 50_000, keep: 2, atLeast: 5000 })
  ctx.agents.update(id, { context: { compaction: false, clearKeep: 9 } })
  await ctx.loop.sendPrompt({ agentId: id, messageId: 'm2', text: 'y' }); await ctx.loop.idle(id)
  assert.equal(claude.calls[1]!.compaction, false)
  assert.equal(claude.calls[1]!.clear!.keep, 9)
  assert.equal(CLEAR_TOOL_USES.keep.value, 6) // default stays when no thresholds are sent
  cleanup()
})

// Regression: ISSUE-001 — settings accepted an invalid timezone, which then broke cron routine creation
// Found by /qa on 2026-10-21
test('settings reject an unknown IANA timezone and leave settings unchanged', () => {
  const { ctx, cleanup } = mk()
  const before = ctx.settings.get().timezone
  assert.throws(() => ctx.settings.put({ timezone: 'Mars/Base' }), (e: any) => e.status === 400 && /timezone: Unknown time zone "Mars\/Base"/.test(e.message))
  assert.equal(ctx.settings.get().timezone, before)
  assert.equal(ctx.settings.put({ timezone: 'America/New_York' }).timezone, 'America/New_York')
  assert.equal(ctx.settings.put({ timezone: 'UTC' }).timezone, 'UTC')
  cleanup()
})
