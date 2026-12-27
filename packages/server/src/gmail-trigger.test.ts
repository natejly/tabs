import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Ctx } from './ctx.js'
import { accounts, net, remember, sealRefresh } from './plugins/google/client.js'
import { cursors, MAX_PER_POLL, pollGmail, subscribed } from './plugins/google/gmail-trigger.js'
import { startJobs } from './plugins/jobs.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'

const real = net.fetch
let urls: URL[] = []
let history: { history?: unknown[]; historyId?: string } = {}
let msgs: Record<string, { threadId: string; snippet: string; labelIds: string[]; payload: { headers: { name: string; value: string }[] } }> = {}
beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'csecret'
  urls = []
  history = {}
  msgs = {}
  net.fetch = async (input) => {
    const u = new URL(String(input))
    urls.push(u)
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
    if (u.pathname.endsWith('/profile')) return json({ historyId: '100' })
    if (u.pathname.endsWith('/history')) return json(history)
    const id = decodeURIComponent(u.pathname.split('/').pop()!)
    return msgs[id] ? json({ id, ...msgs[id] }) : json({ error: { message: 'no' } }, 404)
  }
})
afterEach(() => { net.fetch = real })

const msg = (id: string, from: string, subject: string, labelIds = ['INBOX'], snippet = 'snip') => {
  msgs[id] = { threadId: `t${id}`, snippet, labelIds, payload: { headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }] } }
  return { messagesAdded: [{ message: { id, labelIds } }] }
}
const setup = (script: ConstructorParameters<typeof FakeClaude>[0] = []) => {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude)
  const main = m.ctx.agents.ensureMain().id
  m.ctx.agents.update(main, { plugins: ['core', 'google'] })
  accounts(m.ctx).put({ id: 'main', email: 'me@example.com', refresh: sealRefresh(m.ctx, 'r'), connectedAt: 1, color: 'blue' })
  remember(m.ctx, 'main', 'tok', 3600)
  const watch = (key?: string) => m.ctx.scheduler.create(main, { name: 'Mail', prompt: 'p', trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail', ...(key ? { key } : {}) } })
  return { ...m, claude, main, watch }
}
const fired = (ctx: Ctx) => ctx.scheduler.list().map((r) => r.runs ?? 0)

test('poller: first poll records the historyId; later polls emit one event per inbound message, ignore sent mail, carry no body', async () => {
  const t = setup(Array.from({ length: 5 }, () => [text('q')]))
  try {
    assert.equal(subscribed(t.ctx), false)
    t.watch()
    assert.equal(subscribed(t.ctx), true)
    assert.equal(await pollGmail(t.ctx), 0)
    assert.equal(cursors(t.ctx).get('main')!.historyId, '100')
    history = {
      historyId: '120',
      history: [msg('a', 'Mom <mom@example.com>', 'Hello'), msg('b', 'Me <me@example.com>', 'Mine'), msg('c', 'x@example.com', 'Sent', ['SENT']), msg('a', 'Mom <mom@example.com>', 'Hello')],
    }
    assert.equal(await pollGmail(t.ctx), 1)
    assert.equal(cursors(t.ctx).get('main')!.historyId, '120')
    assert.match(urls.find((u) => u.pathname.endsWith('/history'))!.search, /startHistoryId=100/)
    assert.ok(urls.every((u) => u.searchParams.get('format') !== 'full')) // metadata only, never the body
    await waitFor(() => t.ctx.scheduler.list()[0]!.lastResult !== null)
    assert.equal(t.ctx.scheduler.list()[0]!.runs, 1)
  } finally { t.cleanup() }
})

test('poller: label key narrows; cap of 10 per poll with "and N more"', async () => {
  const t = setup(Array.from({ length: 40 }, () => [text('q')]))
  try {
    const all = t.watch()
    const imp = t.watch('IMPORTANT')
    await pollGmail(t.ctx)
    history = { historyId: '200', history: Array.from({ length: 13 }, (_, i) => msg(`m${i}`, `s${i}@example.com`, `S${i}`, i === 0 ? ['INBOX', 'IMPORTANT'] : ['INBOX'])) }
    assert.equal(await pollGmail(t.ctx), MAX_PER_POLL) // 13 arrived: 10 included, "and 3 more"
    await waitFor(() => (t.ctx.scheduler.get(all.id)!.runs ?? 0) === 1 && (t.ctx.scheduler.get(imp.id)!.runs ?? 0) === 1) // one event per poll, not dropped as busy
    await waitFor(() => t.ctx.scheduler.get(all.id)!.lastResult !== null && t.ctx.scheduler.get(imp.id)!.lastResult !== null)
    const sent = JSON.stringify(t.claude.calls[0]!.messages)
    assert.match(sent, /and 3 more/)
    assert.equal((sent.match(/threadId/g) ?? []).length, MAX_PER_POLL)
  } finally { t.cleanup() }
})

test('poller: an expired position restarts from now; no subscriber drops the position; disconnected account is skipped', async () => {
  const t = setup()
  try {
    t.watch()
    await pollGmail(t.ctx)
    history = { history: undefined }
    net.fetch = async () => new Response(JSON.stringify({ error: { message: 'gone' } }), { status: 404, headers: { 'content-type': 'application/json' } })
    assert.equal(await pollGmail(t.ctx), 0)
    assert.equal(cursors(t.ctx).get('main'), undefined)
    accounts(t.ctx).del('main')
    urls = []
    assert.equal(await pollGmail(t.ctx), 0)
    assert.equal(accounts(t.ctx).get("main"), undefined)
    assert.equal(urls.length, 0)
  } finally { t.cleanup() }
})

test('start: stop function clears the timer; google composes both starts', () => {
  const t = setup()
  try {
    const stop = startJobs(t.ctx, [t.ctx.plugins.get('google')!])
    stop()
    const g = t.ctx.plugins.get('google')!
    assert.equal(g.triggers?.[0]?.event, 'gmail.new_mail')
    assert.equal(typeof g.start!(t.ctx), 'function')
  } finally { t.cleanup() }
})

test('poller: mail whose event was dropped is kept for its routine, and is retried next poll (A13)', async () => {
  const t = setup(Array.from({ length: 5 }, () => [text('q')]))
  try {
    const r = t.watch()
    await pollGmail(t.ctx)
    history = { historyId: '120', history: [msg('a', 'Mom <mom@example.com>', 'Hello')] }
    t.ctx.settings.setHalted(true) // every event is dropped while halted
    assert.equal(await pollGmail(t.ctx), 1)
    assert.deepEqual(cursors(t.ctx).get('main'), { id: 'main', historyId: '120', behind: { [r.id]: ['a'] } })
    t.ctx.settings.setHalted(false)
    assert.equal(await pollGmail(t.ctx), 1)
    assert.deepEqual(cursors(t.ctx).get('main'), { id: 'main', historyId: '120' })
    await waitFor(() => t.ctx.scheduler.list()[0]!.lastResult !== null)
    assert.match(JSON.stringify(t.claude.calls[0]!.messages), /Hello/)
  } finally { t.cleanup() }
})

test('A5: one routine that has to wait does not re-deliver the same mail to the other routine every poll', async () => {
  const t = setup(Array.from({ length: 6 }, () => [text('q')]))
  try {
    const b = t.ctx.agents.create({ name: 'Bot B' } as never).id
    t.ctx.agents.update(b, { plugins: ['core', 'google'] })
    const ra = t.watch()
    t.ctx.scheduler.create(b, { name: 'B mail', prompt: 'p', trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail' } })
    await pollGmail(t.ctx)
    t.ctx.usage.pause(b)
    history = { historyId: '120', history: [msg('a', 'x@evil.example', 'hi')] }
    for (let i = 0; i < 3; i++) { await pollGmail(t.ctx); await new Promise((r) => setTimeout(r, 150)) }
    await waitFor(() => (t.ctx.scheduler.get(ra.id)!.runs ?? 0) > 0)
    assert.equal(t.ctx.scheduler.get(ra.id)!.runs, 1)
    assert.equal(t.claude.calls.length, 1)
  } finally { t.cleanup() }
})
