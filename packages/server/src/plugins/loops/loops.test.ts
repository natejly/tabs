import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { proactivityOf } from '../../agents.js'
import { localDate } from '../../heartbeat.js'
import { accounts } from '../google/client.js'
import { ensureMailWatches } from '../google/brief.js'
import { ensureWatch } from '../routines/watch.js'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'

const morning = new Date('2026-01-15T08:30:00Z')
const noon = new Date('2026-01-15T12:00:00Z')

async function withCtx(fn: (x: { ctx: Ctx; main: Agent }) => Promise<void>) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.settings.put({ timezone: 'UTC' })
  try { await fn({ ctx, main: ctx.agents.ensureMain() }) } finally { cleanup() }
}

const call = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>, source: 'user' | 'heartbeat' = 'user') => {
  const def = ctx.plugins.get('loops')!.tools.find((t) => t.name === name)!
  const turn = { quiet: false, tainted: false, sources: new Set<string>(), source }
  return def.run(input, { ctx, t: { agent: ctx.agents.get(a)! }, turn, source, isChild: false } as never)
}

const texts = (ctx: Ctx, id: string) => ctx.tx.page(id).flatMap((e) => (e.body.kind === 'assistant_text' ? [e.body] : []))

test('loops: only an owner chat can add or close one, and the brief sees overdue and stale', async () => {
  await withCtx(async ({ ctx, main }) => {
    assert.match(await call(ctx, main.id, 'loop_add', { text: 'Send the quote', due: '2020-01-01' }, 'heartbeat'), /chat with the owner/)
    const added = await call(ctx, main.id, 'loop_add', { text: 'Send the quote', due: '2020-01-01' })
    assert.match(added, /Open loop/)
    assert.match(await call(ctx, main.id, 'loop_add', { text: 'Send the quote', due: '2020-01-01' }), /already open/)
    await call(ctx, main.id, 'loop_add', { text: 'Next year', due: '2099-01-01' })
    ctx.store<{ id: string; agentId: string; text: string; due: string | null; createdAt: number }>('loops').put({
      id: 'old', agentId: main.id, text: 'Check the paint', due: null, createdAt: Date.now() - 9 * 86_400_000,
    })
    const block = (await ctx.plugins.get('loops')!.situation!(ctx, main))!
    assert.match(block, /Send the quote \(overdue, was due 2020-01-01\)/)
    assert.match(block, /Check the paint \(stale, open 9 days\)/)
    assert.doesNotMatch(block, /Next year/)
    const id = added.split(' ')[2]!
    assert.match(await call(ctx, main.id, 'loop_done', { id }), /Closed: Send the quote/)
    assert.doesNotMatch((await ctx.plugins.get('loops')!.situation!(ctx, main)) ?? '', /Send the quote/)
    assert.equal(localDate(morning, 'UTC'), '2026-01-15')
  })
})

test('morning brief: one plain message when there is a loop, silence when the day is empty or it is not digest time', async () => {
  await withCtx(async ({ ctx, main }) => {
    ctx.scheduler.tick(noon)
    await call(ctx, main.id, 'loop_add', { text: 'Send the quote', due: '2020-01-01' })
    ctx.inbox.publish({ id: 'q:1', pluginId: 'core', agentId: main.id, kind: 'question', title: 'Pick a time', summary: 'Thursday', actionable: true, href: `chat/${main.id}` })
    assert.equal(texts(ctx, main.id).length, 0)
    ctx.scheduler.tick(morning)
    await waitFor(() => texts(ctx, main.id).length === 1)
    const b = texts(ctx, main.id)[0]!
    assert.equal(b.proactive?.source, 'brief')
    assert.equal(b.proactive?.why, 'Morning brief')
    assert.equal(b.plain, true)
    assert.equal(b.held, undefined)
    assert.match(b.text, /Send the quote \(overdue, was due 2020-01-01\)/)
    assert.match(b.text, /Pick a time: Thursday/)
    ctx.scheduler.tick(new Date('2026-01-15T08:50:00Z'))
    assert.equal(texts(ctx, main.id).length, 1)

    const quiet = ctx.agents.create({ name: 'Quiet' })
    ctx.scheduler.tick(morning)
    await new Promise((r) => setImmediate(r))
    assert.equal(texts(ctx, quiet.id).length, 0)
  })
})

test('heartbeat prompt includes open loops and still stays silent on NO_REPLY', async () => {
  const claude = new FakeClaude([[text('NO_REPLY')]])
  const { ctx, cleanup } = makeCtx(claude)
  ctx.settings.put({ timezone: 'UTC' })
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { proactivity: { ...proactivityOf(main), heartbeat: { enabled: true, everyMinutes: 60 } } })
    await call(ctx, main.id, 'loop_add', { text: 'Send the quote', due: '2020-01-01' })
    assert.equal(await ctx.loop.heartbeat(main.id), true)
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls[0]!.messages), /<situation/)
    assert.match(JSON.stringify(claude.calls[0]!.messages), /overdue, was due 2020-01-01/)
    assert.equal(texts(ctx, main.id).length, 0)
  } finally { cleanup() }
})

test('default watches: one per Gmail account, not recreated after delete; texts only for a Bot that has Messages', async () => {
  await withCtx(async ({ ctx, main }) => {
    accounts(ctx).put({ id: 'a1', email: 'ada@b.co', color: 'blue', refresh: 'x', connectedAt: 1 })
    ensureMailWatches(ctx)
    assert.equal(ctx.scheduler.list().length, 0) // no Bot has Google yet
    ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'google'] })
    ensureMailWatches(ctx)
    const rs = ctx.scheduler.list(main.id)
    assert.equal(rs.length, 1)
    assert.equal(rs[0]!.name, 'New mail · ada@b.co')
    assert.deepEqual(rs[0]!.trigger, { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail', key: 'INBOX@a1' })
    ensureMailWatches(ctx)
    assert.equal(ctx.scheduler.list(main.id).length, 1)
    ctx.scheduler.remove(rs[0]!.id)
    ensureMailWatches(ctx)
    assert.equal(ctx.scheduler.list(main.id).length, 0)

    ensureWatch(ctx, {
      id: 'imessage', agentId: main.id, name: 'New texts', prompt: 'p',
      trigger: { kind: 'plugin', pluginId: 'imessage', event: 'imessage.new_text' },
    })
    assert.equal(ctx.scheduler.list(main.id).filter((r) => r.name === 'New texts').length, 1)
  })
})
