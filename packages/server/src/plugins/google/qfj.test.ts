import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { pickAll } from './accounts.js'
import { accounts, net, readCapped, sealRefresh } from './client.js'
import { senderAddr } from './gmail-trigger.js'
import { holdSend, outbox, sweep } from './outbox.js'
import google from './index.js'
import { drafts, googleWidgets } from './widgets.js'
import { prefs } from './accounts.js'

const realFetch = net.fetch
let ctx: Ctx
let cleanup: () => void
beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'cs'
  const m = makeCtx(new FakeClaude([]))
  ctx = m.ctx
  cleanup = m.cleanup
  accounts(ctx).put({ id: 'main', email: 'me@x.com', color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, holdSeconds: 90 })
  net.fetch = async (input) => {
    const u = new URL(String(input))
    if (u.host === 'oauth2.googleapis.com') return new Response(JSON.stringify({ access_token: 'a', expires_in: 3600 }))
    return new Response('{}', { status: 500 })
  }
})
afterEach(() => { net.fetch = realFetch; cleanup() })
const target = () => { const agent = ctx.agents.ensureMain(); return { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId } }

test('02: the not-allowed message names the real settings path, not a literal ${...}', () => {
  const agent = ctx.agents.ensureMain()
  prefs(ctx).put({ id: agent.id, agentId: agent.id, allowed: [], default: null })
  assert.throws(() => pickAll(ctx, agent.id), (e: Error) => /not allowed this Bot/.test(e.message) && !e.message.includes('${'))
})

test('04: the own-mail skip compares the parsed address, not a substring', () => {
  assert.equal(senderAddr('Alice <ALICE@x.com>'), 'alice@x.com')
  assert.equal(senderAddr('alice@x.com'), 'alice@x.com')
  assert.notEqual(senderAddr('"alice@x.com" <bob@y.com>'), 'alice@x.com')
  assert.notEqual(senderAddr('xalice@x.com'), 'alice@x.com')
  assert.notEqual(senderAddr('bob+alice@x.com@evil.com'), 'alice@x.com')
})

test('06: a draft card cannot send through an account the Bot lost, or below Full Gmail', async () => {
  const agent = ctx.agents.ensureMain()
  drafts(ctx).put({ id: 'D1', agentId: agent.id, accountId: 'main', to: ['p@y.com'], subject: 'S', body: 'hi' })
  const w = { body: { data: { draftId: 'D1', account: { id: 'main', email: 'me@x.com' } } }, agentId: agent.id } as never
  const send = googleWidgets['google.draft']!.actions.send!.run!
  accounts(ctx).put({ ...accounts(ctx).get('main')!, perms: { gmail: 'draft', calendar: 'full', drive: 'full' } })
  await assert.rejects(send(ctx, w, {}, (async () => '') as never), (e: { status?: number; message: string }) => e.status === 409 && /allows/.test(e.message))
  assert.equal(outbox(ctx).list().length, 0)
  accounts(ctx).put({ ...accounts(ctx).get('main')!, perms: undefined })
  prefs(ctx).put({ id: agent.id, agentId: agent.id, allowed: [], default: null })
  await assert.rejects(send(ctx, w, {}, (async () => '') as never), (e: { status?: number; message: string }) => e.status === 409 && /no longer allowed/.test(e.message))
  assert.equal(outbox(ctx).list().length, 0)
})

test('07: the sweep cancels a held send when the send policy is block', async () => {
  const agent = ctx.agents.ensureMain()
  await holdSend({ ctx, t: target() } as never, accounts(ctx).get('main')!, { to: ['a@x.com'], subject: 'Hi', body: 'x' })
  const row = outbox(ctx).list()[0]!
  assert.equal(row.status, 'held')
  ctx.plugins.policy = ((p: string, k: string) => (p === 'google' && k === 'gmail_send' ? 'block' : 'allow')) as never
  await sweep(ctx, row.dueAt + 1)
  assert.equal(outbox(ctx).get(row.id)!.status, 'cancelled')
  assert.equal(agent.id, row.agentId)
})

test('08: revoke and userinfo time out instead of hanging (signal passed)', async () => {
  const seen: (AbortSignal | null | undefined)[] = []
  net.fetch = async (_i, init) => { seen.push(init?.signal); return new Response('{}') }
  const { removeAccount } = await import('./accounts.js')
  await removeAccount(ctx, accounts(ctx).get('main')!)
  assert.ok(seen[0], 'revoke has an abort signal')
})

test('10: a text body past the cap throws and stops reading', async () => {
  let pulled = 0
  const body = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(1000)); if (pulled > 1000) c.close() } })
  await assert.rejects(readCapped(new Response(body), 5000), /too large/)
  assert.ok(pulled < 20, `stopped early (${pulled})`)
  assert.equal(await readCapped(new Response('ok'), 5000), 'ok')
})

test('13: calendar_create rejects more than 20 attendees', async () => {
  const def = google.tools.find((t) => t.name === 'calendar_create')!
  const agent = ctx.agents.ensureMain()
  const c = { ctx, t: { agent }, trusted: undefined } as never
  const mails = (n: number) => Array.from({ length: n }, (_, i) => `u${i}@x.com`)
  const base = { title: 'T', start: '2026-01-01T10:00:00', end: '2026-01-01T11:00:00' }
  await assert.rejects(def.run({ ...base, attendees: mails(21) }, c), /at most 20/)
  await assert.rejects(def.run({ ...base, attendees: mails(20) }, c), (e: Error) => !/at most 20/.test(e.message))
})
