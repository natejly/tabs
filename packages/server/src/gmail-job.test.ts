import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Ctx } from './ctx.js'
import { accounts, net, remember, sealRefresh } from './plugins/google/client.js'
import { TICK_MS } from './plugins/google/calendar-trigger.js'
import { prefs } from './plugins/google/accounts.js'
import { cursors, gmailJob, MAX_PER_POLL, pollGmail, POLL_MS } from './plugins/google/gmail-trigger.js'
import { startJobs } from './plugins/jobs.js'
import { HELD_MAX, holdOf } from './plugins/routines/hold.js'
import { MAX_RUNS_PER_HOUR, Triggers } from './plugins/routines/triggers.js'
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

const MIN = 60_000, HOUR = 60, DAY = 24 * HOUR // the last two in minutes, as `minute` counts
type Mail = { id: string; labels?: string[]; account?: string }
/** A mailbox per account and a clock the test moves. `until(model)`: how long that model's plan is out. `told`: per routine, the mail each of its runs was told of. */
const inbox = (until: (model: string) => number) => {
  const m = makeCtx(Object.assign(new FakeClaude([]), { limitedUntil: until })), { ctx } = m
  const T0 = Math.floor(Date.now() / MIN) * MIN
  const mail: Mail[] = []
  const box = { expired: -1, fails: 0 }
  net.fetch = async (input, init) => {
    const u = new URL(String(input)), json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
    const account = new Headers(init?.headers).get('authorization')!.replace('Bearer tok-', '')
    if (u.pathname.endsWith('/profile')) return json({ historyId: String(mail.length) })
    if (u.pathname.endsWith('/history')) {
      const from = Number(u.searchParams.get('startHistoryId'))
      if (from <= box.expired) return json({ error: { message: 'gone' } }, 404)
      return json({ historyId: String(mail.length), history: mail.slice(from).filter((x) => (x.account ?? 'main') === account).map((x) => ({ messagesAdded: [{ message: { id: x.id, labelIds: x.labels ?? ['INBOX'] } }] })) })
    }
    const id = u.pathname.split('/').at(-1)!
    return json({ id, threadId: id, labelIds: mail.find((x) => x.id === id)!.labels ?? ['INBOX'], snippet: `The text of ${id}. `.repeat(20), payload: { headers: [{ name: 'From', value: `Sam <${id}@example.com>` }, { name: 'Subject', value: `Subject ${id}` }] } })
  }
  const main = ctx.agents.ensureMain().id
  ctx.agents.update(main, { plugins: ['core', 'google'] })
  const connect = (id: string) => { accounts(ctx).put({ id, email: `${id}@example.com`, refresh: sealRefresh(ctx, 'r'), connectedAt: 1, color: 'blue' }); remember(ctx, id, `tok-${id}`, 3600) }
  connect('main')
  ctx.triggers.notifier = { push: async () => 'sent' }
  const told: Record<string, string[][]> = {}, texts: string[] = []
  ctx.loop.runIsolated = (async (o: { text: string; wrapAs: string }) => {
    texts.push(o.text)
    ;(told[o.wrapAs] ??= []).push([...o.text.matchAll(/"subject":"Subject (\w+)"/g)].map((x) => x[1]!))
    if (box.fails-- > 0) throw Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' })
    return ''
  }) as never
  const routine = (name = 'Mail', key?: string, agentId = main) => ctx.scheduler.create(agentId, { name, prompt: 'answer it', trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail', ...(key ? { key } : {}) } })
  const idle = () => waitFor(() => ctx.scheduler.list().every((r) => !ctx.triggers.busy(r.id)))
  const minute = async (k: number) => {
    ctx.triggers.now = () => T0 + k * MIN
    ctx.triggers.tickOnce()
    await gmailJob.run(ctx, new AbortController().signal)
    await idle()
  }
  const minutes = async (from: number, n: number) => { for (let i = 0; i < n; i++) await minute(from + i) }
  /** `n` mails from `from` on, one every three minutes: fewer than the hourly limit of runs. Returns the minute after the last. */
  const arrive = async (k: number, from: number, n: number, labels?: string[]) => {
    for (let i = from; i < from + n; i++, k += 3) { mail.push({ id: `m${i}`, labels }); await minute(k) }
    return k
  }
  return { ...m, main, mail, box, connect, told, texts, routine, idle, minute, minutes, arrive }
}
const upTo = (n: number, from = 1): string[] => Array.from({ length: n - from + 1 }, (_, i) => `m${from + i}`)
const sorted = (told: string[][] = []): string[] => told.flat().sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
const reset = DAY + 5

test('mail that comes while the Claude plan is out: after the reset every mail is told once, in as few runs as it fits in', async () => {
  for (const [count, most] of [[12, 2], [HELD_MAX + MAX_PER_POLL - 1, 4], [HELD_MAX + 2 * MAX_PER_POLL + 5, 6]] as const) { // the others: more than can wait, so Gmail is asked for the rest again
    let until = 0
    const t = inbox(() => until), { ctx } = t
    try {
      const r = t.routine()
      await t.minute(0)
      until = Date.now() + DAY * MIN
      let k = 1
      for (let i = 1; i <= count; i++) {
        k = await t.arrive(k, i, 1)
        await t.minute(k - 1) // nothing new in this one
      }
      assert.deepEqual(t.told, {})
      assert.equal(holdOf(ctx, r.id)!.events.length, Math.min(count, HELD_MAX)) // each kept once, and none pushed out
      until = 0
      await t.minutes(reset, 10)
      assert.deepEqual(sorted(t.told.Mail), upTo(count))
      assert.ok(t.told.Mail!.length <= most, `${t.told.Mail!.length} runs`)
      assert.doesNotMatch(t.texts.join(), /and \d+ more/) // no mail is only a number
      assert.equal(holdOf(ctx, r.id), undefined)
      assert.equal(ctx.inbox.get('routine-fail:all:plan'), undefined)
      assert.deepEqual(cursors(ctx).get('main'), { id: 'main', historyId: String(count) })
      // From here on it is like any other again: a burst within a minute is one run that says how many more there were.
      t.mail.push(...upTo(count + MAX_PER_POLL + 3, count + 1).map((id) => ({ id })))
      await t.minutes(reset + 10, 3)
      assert.deepEqual(t.told.Mail!.at(-1), upTo(count + MAX_PER_POLL, count + 1))
      assert.match(t.texts.at(-1)!, /and 3 more/)
    } finally { t.cleanup() }
  }
})

test('a routine that can take no more mail during the outage holds back no other routine of that account', async (tt) => {
  await tt.test('another Bot, on a model that still works: each mail as it comes, once, also after a restart', async () => {
    let until = 0
    const t = inbox((model) => (/haiku/.test(model) ? 0 : until)), { ctx } = t
    try {
      const other = ctx.agents.create({ name: 'Other', plugins: ['core', 'google'], model: 'claude-haiku-4-5' })
      t.routine('Limited')
      t.routine('Free', undefined, other.id)
      await t.minute(0)
      until = Date.now() + DAY * MIN
      let k = await t.arrive(1, 1, 30)
      ctx.triggers = Object.assign(new Triggers(ctx), { notifier: ctx.triggers.notifier }) // only what is on disk is left
      k = await t.arrive(k, 31, 15)
      assert.deepEqual(t.told.Free, upTo(45).map((id) => [id]))
      assert.equal(t.told.Limited, undefined)
      // A routine made now does not look back, and one that is gone leaves nothing behind.
      const late = t.routine('Late', undefined, other.id), gone = t.routine('Gone')
      await t.minute(k++)
      k = await t.arrive(k, 46, HELD_MAX + 1)
      assert.deepEqual(sorted(t.told.Late), upTo(45 + HELD_MAX + 1, 46))
      assert.equal(Object.keys(cursors(ctx).get('main')!.behind!).length, 2)
      ctx.scheduler.remove(gone.id); ctx.scheduler.remove(late.id)
      until = 0
      await t.minutes(reset, 12)
      assert.deepEqual(sorted(t.told.Limited), upTo(66))
      assert.deepEqual(sorted(t.told.Free), upTo(66))
      assert.deepEqual(cursors(ctx).get('main'), { id: 'main', historyId: '66' })
    } finally { t.cleanup() }
  })
  await tt.test('the same Bot, one routine for all mail and one for a label', async () => {
    let until = 0
    const t = inbox(() => until)
    try {
      t.routine('All')
      const some = t.routine('Important', 'IMPORTANT')
      await t.minute(0)
      until = Date.now() + DAY * MIN
      let k = await t.arrive(1, 1, HELD_MAX)
      k = await t.arrive(k, HELD_MAX + 1, HELD_MAX, ['INBOX', 'IMPORTANT'])
      assert.deepEqual(holdOf(t.ctx, some.id)!.events.length, HELD_MAX)
      k = await t.arrive(k, 2 * HELD_MAX + 1, 1, ['INBOX', 'IMPORTANT']) // now both are full
      k = await t.arrive(k, 2 * HELD_MAX + 2, 5)
      k = await t.arrive(k, 2 * HELD_MAX + 7, 1, ['INBOX', 'IMPORTANT'])
      until = 0
      await t.minutes(reset, 12)
      assert.deepEqual(sorted(t.told.All), upTo(47))
      assert.deepEqual(sorted(t.told.Important), [...upTo(41, 21), 'm47']) // what it catches up on is its own mail only
    } finally { t.cleanup() }
  })
  await tt.test('its place expires at Google: it goes on from now, and the others lose nothing', async () => {
    let until = 0
    const t = inbox((model) => (/haiku/.test(model) ? 0 : until))
    try {
      const other = t.ctx.agents.create({ name: 'Other', plugins: ['core', 'google'], model: 'claude-haiku-4-5' })
      t.routine('Limited')
      t.routine('Free', undefined, other.id)
      await t.minute(0)
      until = Date.now() + DAY * MIN
      await t.arrive(1, 1, 25)
      t.box.expired = HELD_MAX
      until = 0
      await t.minutes(reset, 5)
      await t.arrive(reset + 5, 26, 1)
      assert.deepEqual(sorted(t.told.Limited), [...upTo(HELD_MAX), 'm26'])
      assert.deepEqual(sorted(t.told.Free), upTo(26))
    } finally { t.cleanup() }
  })
})

test('a long outage: mail beyond the hourly limit of runs waits for the next hour, it is not dropped', async () => {
  let until = 0
  const t = inbox(() => until)
  try {
    t.routine()
    await t.minute(0)
    until = Date.now() + DAY * MIN
    const k = await t.arrive(1, 1, HELD_MAX)
    const count = HELD_MAX + (MAX_RUNS_PER_HOUR + 5) * MAX_PER_POLL
    t.mail.push(...upTo(count, HELD_MAX + 1).map((id) => ({ id })))
    await t.minutes(k, 2)
    until = 0
    await t.minutes(reset, HOUR)
    assert.equal(t.told.Mail!.length, MAX_RUNS_PER_HOUR)
    await t.minutes(reset + HOUR, 15)
    assert.deepEqual(sorted(t.told.Mail), upTo(count))
  } finally { t.cleanup() }
})

test('mail that waited is not told once its account is taken from the Bot: a card has it, and "Run now" is the owner\'s yes', async (tt) => {
  const NAME = 'Mail did not run: its event is no longer available to this Bot'
  const cards = (ctx: Ctx) => ctx.inbox.list().filter((i) => i.id.startsWith('routine-fail:')).map((i) => [i.title, i.summary])
  /** One mail in each account; `take` is what the owner does before they are run. */
  const world = () => {
    const box = { until: 0 }, t = inbox(() => box.until)
    t.connect('work')
    t.ctx.triggers.retryMs = 60
    const r = t.routine()
    return { ...t, r, plan: box, take: () => prefs(t.ctx).put({ id: t.main, agentId: t.main, allowed: ['main'], default: null }), both: () => t.mail.push({ id: 'w1', account: 'work' }, { id: 'w2', account: 'work' }, { id: 'm1' }) }
  }
  for (const how of ['account', 'gmail off'] as const) await tt.test(`it waited for the plan (${how})`, async () => {
    const t = world(), { ctx } = t
    try {
      await t.minute(0)
      t.plan.until = Date.now() + DAY * MIN
      t.mail.push({ id: 'w1', account: 'work' }); await t.minute(1)
      t.mail.push({ id: 'w2', account: 'work' }, { id: 'm1' }); await t.minute(2)
      if (how === 'account') t.take()
      else accounts(ctx).put({ ...accounts(ctx).get('work')!, perms: { gmail: 'off', calendar: 'full', drive: 'full' } })
      t.plan.until = 0
      await t.minutes(reset, 3)
      assert.deepEqual(t.told.Mail, [['m1']])
      assert.deepEqual(cards(ctx), [[NAME, how === 'account' ? 'This Bot may not use that Google account.' : 'Gmail is off for that Google account.']])
      await ctx.inbox.act(`routine-fail:${t.r.id}:needs`, 'run', { owner: true })
      await waitFor(() => t.told.Mail!.length === 2)
      await t.idle()
      assert.deepEqual(t.told.Mail![1], ['w1', 'w2'])
      assert.deepEqual([holdOf(ctx, t.r.id), cards(ctx)], [undefined, []])
    } finally { t.cleanup() }
  })
  await tt.test('it waited behind a long run', async () => {
    const t = world(), { ctx } = t, run = ctx.loop.runIsolated
    let open!: () => void
    const long = new Promise<void>((res) => { open = res })
    try {
      await t.minute(0)
      ctx.loop.runIsolated = (async (o: never) => { ctx.loop.runIsolated = run; await long; return run(o) }) as never
      t.mail.push({ id: 'm1' })
      const first = t.minute(1)
      await waitFor(() => ctx.triggers.busy(t.r.id))
      t.mail.push({ id: 'w1', account: 'work' }, { id: 'm2' })
      await gmailJob.run(ctx, new AbortController().signal)
      assert.equal(holdOf(ctx, t.r.id)!.events.length, 3)
      t.take()
      open()
      await first
      await waitFor(() => t.told.Mail?.length === 2)
      await t.idle()
      assert.deepEqual(t.told.Mail, [['m1'], ['m2']])
      assert.equal(cards(ctx)[0]![0], NAME)
      assert.equal(holdOf(ctx, t.r.id)!.events.length, 1)
    } finally { open(); t.cleanup() }
  })
  await tt.test('it waited for a retry after a network failure', async () => {
    const t = world(), { ctx } = t
    try {
      await t.minute(0)
      t.plan.until = Date.now() + DAY * MIN
      t.both(); await t.minute(1)
      t.plan.until = 0
      t.box.fails = 1
      ctx.triggers.now = () => Date.now() + 2 * DAY * MIN
      ctx.triggers.tickOnce()
      await waitFor(() => t.told.Mail?.length === 1)
      assert.deepEqual(t.told.Mail![0]!.sort(), ['m1', 'w1', 'w2'])
      t.take()
      await t.idle()
      assert.deepEqual(t.told.Mail!.slice(1), [['m1']])
      assert.equal(cards(ctx)[0]![0], NAME)
      assert.equal(holdOf(ctx, t.r.id)!.events.length, 1) // the two of the work account came as one event
    } finally { t.cleanup() }
  })
})
