import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { clear, flushHeld, net, push, resetPushLimits, saveConfig } from './push.js'
import { heldPushes, quiet } from './quiet.js'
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
