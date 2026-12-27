import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { accounts, net, remember, sealRefresh } from './plugins/google/client.js'
import { TICK_MS } from './plugins/google/calendar-trigger.js'
import { cursors, gmailJob, pollGmail, POLL_MS } from './plugins/google/gmail-trigger.js'
import { startJobs } from './plugins/jobs.js'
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
