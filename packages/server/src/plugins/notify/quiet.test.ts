import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { clear, clock, flushHeld, net, push, resetPushLimits, saveConfig } from './push.js'
import { heldPushes, inQuietWindow, quiet, quietStore } from './quiet.js'
import { ownerSeen } from '../../ownerseen.js'

const real = net.fetch
let bodies: string[] = []
const at = (hhmm: string) => { quiet.enabled = true; quiet.now = () => new Date(`2026-03-02T${hhmm}:00Z`) }
beforeEach(() => { bodies = []; resetPushLimits(); net.fetch = async (_u, init) => { bodies.push(String(init?.body ?? '')); return new Response('ok') } })
afterEach(() => { net.fetch = real; quiet.enabled = false; quiet.now = () => new Date() })

test('quiet hours hold a push, let timed and blocking ones through, and send one summary after', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ timezone: 'UTC' } as never, 'owner')
    saveConfig(ctx, { topic: 'quiet-test-topic' })
    const bot = ctx.agents.ensureMain().id // default hours 09:00-21:00
    at('23:30')
    assert.equal(await push(ctx, bot, { title: 'Bot', message: 'New message' }), 'held')
    assert.equal(await push(ctx, bot, { title: 'Bot', message: 'New message' }), 'held')
    assert.equal(await push(ctx, bot, { message: 'Routine failed' }), 'held')
    assert.equal(await push(ctx, bot, { message: 'Already handled', id: 'x:1' }), 'held')
    await clear(ctx, 'x:1')
    assert.deepEqual(bodies, [])
    assert.equal(await push(ctx, bot, { message: 'Take your pills', evenQuiet: true }), 'sent')
    await flushHeld(ctx)
    assert.equal(bodies.length, 1, 'still quiet')
    at('09:00')
    await flushHeld(ctx)
    await flushHeld(ctx)
    assert.deepEqual(bodies.slice(1), ['While it was quiet: Bot: New message · Routine failed'])
    assert.equal(heldPushes(ctx).list().length, 0)
    // Someone still typing at 23:30 is up: nothing is held until they have been away two hours.
    at('23:30')
    ownerSeen(ctx, quiet.now().getTime() - 3_600_000)
    assert.equal(await push(ctx, bot, { message: 'A coding session failed' }), 'sent')
    ownerSeen(ctx, quiet.now().getTime() - 3 * 3_600_000)
    assert.equal(await push(ctx, bot, { message: 'A coding session failed' }), 'held')
  } finally { cleanup() }
})

test('a summary that could not be sent is kept and tried again', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const now = clock.now
  try {
    ctx.settings.put({ timezone: 'UTC' } as never, 'owner')
    saveConfig(ctx, { topic: 'quiet-test-topic' })
    let t = Date.now()
    clock.now = () => t
    at('23:30')
    assert.equal(await push(ctx, ctx.agents.ensureMain().id, { message: 'Routine failed' }), 'held')
    at('09:00')
    const online = net.fetch
    let tries = 0
    net.fetch = async () => { tries++; throw new Error('fetch failed') }
    await flushHeld(ctx)
    await flushHeld(ctx)
    assert.equal(tries, 1, 'not again right away')
    assert.equal(heldPushes(ctx).list().length, 1)
    net.fetch = online
    t += 121_000
    await flushHeld(ctx)
    assert.deepEqual(bodies, ['While it was quiet: Routine failed'])
    assert.equal(heldPushes(ctx).list().length, 0)
  } finally { clock.now = now; cleanup() }
})

test("the owner's quiet hours replace the Bots' active hours, on the days the window starts", async () => {
  // 2026-03-02 is a Monday. Overnight, the morning half belongs to the evening before.
  const q = { on: true, start: '22:00', end: '07:00', days: [1] }
  const in_ = (iso: string) => inQuietWindow(new Date(iso), 'UTC', q)
  assert.deepEqual([in_('2026-03-02T23:00:00Z'), in_('2026-03-03T06:00:00Z'), in_('2026-03-02T06:00:00Z'), in_('2026-03-03T23:00:00Z'), in_('2026-03-02T12:00:00Z')], [true, true, false, false, false])
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ timezone: 'UTC' } as never, 'owner')
    saveConfig(ctx, { topic: 'quiet-test-topic' })
    const bot = ctx.agents.ensureMain().id
    quietStore(ctx).put({ id: 'main', on: true, start: '12:00', end: '13:00', days: [1] })
    at('12:30')
    assert.equal(await push(ctx, bot, { message: 'New message' }), 'held', 'inside the window, though the Bot is active')
    at('23:30')
    assert.equal(await push(ctx, bot, { message: 'New message' }), 'sent', 'outside it, though the Bot is not')
  } finally { cleanup() }
})
