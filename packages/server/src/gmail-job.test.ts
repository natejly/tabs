import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { accounts, net, remember, sealRefresh } from './plugins/google/client.js'
import { TICK_MS } from './plugins/google/calendar-trigger.js'
import { cursors, gmailJob, MAX_PER_POLL, pollGmail, POLL_MS } from './plugins/google/gmail-trigger.js'
import { startJobs } from './plugins/jobs.js'
import { HELD_MAX, holdOf } from './plugins/routines/hold.js'
import { FakeClaude, makeCtx, waitFor } from './testutil.js'

const real = net.fetch
let urls: URL[] = []
beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'csecret'
  urls = []
  net.fetch = async (input) => {
    const u = new URL(String(input))
    urls.push(u)
    return new Response(JSON.stringify(u.pathname.endsWith('/profile') ? { historyId: '100' } : {}), { status: 200, headers: { 'content-type': 'application/json' } })
  }
})
afterEach(() => { net.fetch = real })

const setup = () => {
  const m = makeCtx(new FakeClaude([]))
  const main = m.ctx.agents.ensureMain().id
  m.ctx.agents.update(main, { plugins: ['core', 'google'] })
  accounts(m.ctx).put({ id: 'main', email: 'me@example.com', refresh: sealRefresh(m.ctx, 'r'), connectedAt: 1, color: 'blue' })
  remember(m.ctx, 'main', 'tok', 3600)
  m.ctx.scheduler.create(main, { name: 'Mail', prompt: 'p', trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail' } })
  return m
}

test('google exposes its polls as jobs; start() no longer owns the timer', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const g = ctx.plugins.get('google')!
    assert.deepEqual(g.jobs?.map((j) => [j.id, j.every]), [['gmail-trigger', POLL_MS], ['calendar-trigger', TICK_MS]])
  } finally { cleanup() }
})

test('job run polls when a routine subscribes (records the position) and does nothing with no subscriber', async () => {
  const t = setup()
  try {
    await gmailJob.run(t.ctx, new AbortController().signal)
    assert.equal(cursors(t.ctx).get('main')?.historyId, '100')
  } finally { t.cleanup() }
  urls = []
  const none = makeCtx(new FakeClaude([]))
  try { await gmailJob.run(none.ctx, new AbortController().signal); assert.equal(urls.length, 0) } finally { none.cleanup() }
})

test('runner: ticks poll, and none run while halted (Stop all)', async () => {
  const t = setup()
  const stop = startJobs(t.ctx, [{ ...t.ctx.plugins.get('google')!, jobs: [{ ...gmailJob, every: 10 }] }])
  try {
    await waitFor(() => urls.length > 0)
    t.ctx.settings.setHalted(true)
    await new Promise((r) => setTimeout(r, 40))
    const n = urls.length
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(urls.length, n)
  } finally { stop(); t.cleanup() }
})

test('an aborted signal stops before polling the next account (no fetch, no cursor)', async () => {
  const t = setup()
  try {
    const ac = new AbortController()
    ac.abort()
    assert.equal(await pollGmail(t.ctx, undefined, ac.signal), 0)
    assert.equal(urls.length, 0)
    assert.equal(cursors(t.ctx).get('main'), undefined)
  } finally { t.cleanup() }
})

test('mail that comes while the Claude plan is out: after the reset every mail is told once, in as few runs as it fits in', async () => {
  const MIN = 60_000, T0 = Math.floor(Date.now() / MIN) * MIN
  for (const [count, most] of [[12, 2], [HELD_MAX + MAX_PER_POLL - 1, 4]] as const) { // the second: more than can wait, so Gmail is asked for the rest again
    let until = 0
    const m = makeCtx(Object.assign(new FakeClaude([]), { limitedUntil: () => until })), { ctx } = m
    try {
      const mail: string[] = []
      net.fetch = async (input) => {
        const u = new URL(String(input)), json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } })
        const added = (id: string) => ({ messagesAdded: [{ message: { id, labelIds: ['INBOX'] } }] })
        if (u.pathname.endsWith('/profile')) return json({ historyId: '0' })
        if (u.pathname.endsWith('/history')) return json({ historyId: String(mail.length), history: mail.slice(Number(u.searchParams.get('startHistoryId'))).map(added) })
        const id = u.pathname.split('/').at(-1)!
        return json({ id, threadId: id, labelIds: ['INBOX'], snippet: `The text of ${id}. `.repeat(20), payload: { headers: [{ name: 'From', value: `Sam <${id}@example.com>` }, { name: 'Subject', value: `Subject ${id}` }] } })
      }
      const main = ctx.agents.ensureMain().id
      ctx.agents.update(main, { plugins: ['core', 'google'] })
      accounts(ctx).put({ id: 'main', email: 'me@example.com', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, color: 'blue' })
      remember(ctx, 'main', 'tok', 3600)
      ctx.triggers.notifier = { push: async () => 'sent' }
      const told: string[][] = []
      ctx.loop.runIsolated = (async (o: { text: string }) => { told.push([...o.text.matchAll(/"subject":"Subject (\w+)"/g)].map((x) => x[1]!)); return '' }) as never
      const r = ctx.scheduler.create(main, { name: 'Mail', prompt: 'answer it', trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail' } })
      const minute = async (k: number) => {
        ctx.triggers.now = () => T0 + k * MIN
        ctx.triggers.tickOnce()
        await gmailJob.run(ctx, new AbortController().signal)
        await waitFor(() => !ctx.triggers.busy(r.id))
      }
      await minute(0)
      until = Date.now() + 24 * 60 * MIN
      let k = 1
      for (let i = 1; i <= count; i++) {
        mail.push(`m${i}`)
        await minute(k++); await minute(k++) // nothing new in the second
      }
      assert.deepEqual(told, [])
      assert.equal(holdOf(ctx, r.id)!.events.length, Math.min(count, HELD_MAX)) // each kept once, and none pushed out
      until = 0
      for (let i = 0; i < 10; i++) await minute(24 * 60 + 5 + i)
      assert.deepEqual(told.flat().sort(), [...mail].sort())
      assert.ok(told.length <= most, `${told.length} runs`)
      assert.equal(holdOf(ctx, r.id), undefined)
      assert.equal(ctx.inbox.get('routine-fail:all:plan'), undefined)
    } finally { m.cleanup() }
  }
})
