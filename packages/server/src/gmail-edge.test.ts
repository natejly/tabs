import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { accounts, net, remember, sealRefresh } from './plugins/google/client.js'
import { cursors, pollGmail, subscribed } from './plugins/google/gmail-trigger.js'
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

test('poller: one message that fails to load (deleted before the fetch) does not lose the rest of the batch', async () => {
  const t = setup([[text('q')]])
  try {
    t.watch()
    await pollGmail(t.ctx)
    history = { historyId: '130', history: [msg('gone', 'a@example.com', 'A'), msg('ok', 'b@example.com', 'B')] }
    delete msgs.gone
    assert.equal(await pollGmail(t.ctx), 1)
    assert.equal(cursors(t.ctx).get('main')!.historyId, '130')
    await waitFor(() => t.ctx.scheduler.list()[0]!.lastResult !== null)
    assert.match(JSON.stringify(t.claude.calls[0]!.messages), /B/)
  } finally { t.cleanup() }
})

test('poller: a server error on history keeps the saved position; pages are followed; empty history emits nothing', async () => {
  const t = setup()
  try {
    t.watch()
    await pollGmail(t.ctx)
    const real = net.fetch
    net.fetch = async () => new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500, headers: { 'content-type': 'application/json' } })
    await assert.rejects(pollGmail(t.ctx))
    assert.equal(cursors(t.ctx).get('main')!.historyId, '100')
    net.fetch = real
    history = { historyId: '110' }
    assert.equal(await pollGmail(t.ctx), 0)
    assert.equal(cursors(t.ctx).get('main')!.historyId, '110')
    // an account that needs reconnecting is skipped
    accounts(t.ctx).put({ ...accounts(t.ctx).get('main')!, invalid: true } as never)
    urls = []
    assert.equal(await pollGmail(t.ctx), 0)
    assert.equal(urls.length, 0)
  } finally { t.cleanup() }
})

test('poller: a keyed routine is not woken by mail without its label; only the owner own mail yields no event', async () => {
  const t = setup([[text('q')]])
  try {
    const imp = t.watch('IMPORTANT')
    await pollGmail(t.ctx)
    history = { historyId: '140', history: [msg('own', 'Me <ME@example.com>', 'mine'), msg('n', 'x@example.com', 'N', ['INBOX'])] }
    assert.equal(await pollGmail(t.ctx), 1)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(t.ctx.scheduler.get(imp.id)!.runs, 0)
    assert.equal(t.claude.calls.length, 0)
  } finally { t.cleanup() }
})

test('poller: a transient error while loading a message keeps the position so the next poll retries it', async () => {
  const t = setup([[text('q')]])
  try {
    t.watch()
    await pollGmail(t.ctx)
    history = { historyId: '150', history: [msg('a', 'a@example.com', 'A')] }
    const real = net.fetch
    net.fetch = async (i, o) => (new URL(String(i)).pathname.includes('/messages/') ? new Response('{}', { status: 503 }) : real(i, o))
    await assert.rejects(pollGmail(t.ctx))
    assert.equal(cursors(t.ctx).get('main')!.historyId, '100')
    net.fetch = real
    assert.equal(await pollGmail(t.ctx), 1)
    assert.equal(cursors(t.ctx).get('main')!.historyId, '150')
    await waitFor(() => t.ctx.scheduler.list()[0]!.lastResult !== null)
  } finally { t.cleanup() }
})
