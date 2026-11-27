import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { accounts, net, sealRefresh } from './client.js'
import { holdSend, outbox, startOutbox, sweep } from './outbox.js'

const realFetch = net.fetch
let ctx: Ctx
let cleanup: () => void
let atSend: string | undefined
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'cs'
  const m = makeCtx(new FakeClaude([]))
  ctx = m.ctx
  cleanup = m.cleanup
  accounts(ctx).put({ id: 'main', email: 'me@x.com', color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, holdSeconds: 0 })
  net.fetch = async (input) => {
    const u = new URL(String(input))
    if (u.host === 'oauth2.googleapis.com') return json({ access_token: 'a', expires_in: 3600 })
    if (u.pathname.endsWith('/messages/send')) { atSend = outbox(ctx).list()[0]?.status; return json({ id: 'm1' }) }
    return json({}, 404)
  }
})
afterEach(() => { net.fetch = realFetch; cleanup() })

const send = () => {
  const agent = ctx.agents.ensureMain()
  return holdSend({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId } } as never, accounts(ctx).get('main')!, { to: ['a@x.com'], subject: 'Hi', body: 'x' })
}

test('hold 0: the row is stored as sending before Gmail is called, and ends as sent', async () => {
  assert.equal(await send(), 'Sent')
  assert.equal(atSend, 'sending')
  assert.equal(outbox(ctx).list()[0]!.status, 'sent')
})

test('hold 0: a crash mid-send leaves a sending row that the next sweep reports as unknown, not as unsent', async () => {
  const row = outbox(ctx).put({ id: 'dead', agentId: 'a', tAgentId: 'a', entryId: '', accountId: 'main', to: ['a@x.com'], subject: 'Hi', body: 'x', dueAt: 1, status: 'sending' })
  await sweep(ctx)
  assert.equal(outbox(ctx).get(row.id)!.status, 'failed')
})

test('a failing boot sweep tells the owner instead of vanishing', async () => {
  accounts(ctx).put({ ...accounts(ctx).get('main')!, holdSeconds: 90 })
  await send()
  ctx.settings.get = () => { throw new Error('settings down') }
  const stop = startOutbox(ctx)
  stop()
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(ctx.inbox.get('google:boot-sweep'))
})

test('a held email shows its one outbox card, not a second "Email about to send" notice', async () => {
  accounts(ctx).put({ ...accounts(ctx).get('main')!, holdSeconds: 90 })
  await send()
  const cards = ctx.tx.page(ctx.agents.ensureMain().id, undefined, 100).filter((e) => e.body.kind === 'widget' || e.body.kind === 'outbox')
  assert.deepEqual(cards.map((e) => e.body.kind), ['outbox'])
  assert.equal(ctx.inbox.list().length, 0)
})
