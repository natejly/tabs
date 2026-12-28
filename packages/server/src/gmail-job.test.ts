import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Ctx } from './ctx.js'
import { accounts, net, remember, sealRefresh } from './plugins/google/client.js'
import { TICK_MS } from './plugins/google/calendar-trigger.js'
import { prefs, removeAccount } from './plugins/google/accounts.js'
import { cursors, gmailJob, MAX_PER_POLL, pollGmail, POLL_MS } from './plugins/google/gmail-trigger.js'
import { PlanStop } from './plugins/chatgpt/pay.js'
import { startJobs } from './plugins/jobs.js'
import { ProviderError } from './providers/wire.js'
import { flag } from './plugins/routines/failures.js'
import { HELD_MAX, type Hold, holdOf } from './plugins/routines/hold.js'
import { listRuns } from './plugins/routines/runs.js'
import { MAX_RUNS_PER_HOUR, PENDING_MAX, Triggers } from './plugins/routines/triggers.js'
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
type Mail = { id: string; labels?: string[]; account?: string; from?: string; subject?: string; snippet?: string }
/** A mailbox per account and a clock the test moves. `until(model)`: how long that model's plan is out. `told`: per routine, the mail each of its runs was told of. `box.read` is called as a mail is fetched. */
const inbox = (until: (model: string) => number) => {
  const m = makeCtx(Object.assign(new FakeClaude([]), { limitedUntil: until })), { ctx } = m
  const T0 = Math.floor(Date.now() / MIN) * MIN
  const mail: Mail[] = []
  const box = { expired: -1, fails: 0, read: (_id: string): void => {} }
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
    box.read(id)
    const x = mail.find((y) => y.id === id)!
    return json({ id, threadId: id, labelIds: x.labels ?? ['INBOX'], snippet: x.snippet ?? `The text of ${id}. `.repeat(20), payload: { headers: [{ name: 'From', value: x.from ?? `Sam <${id}@example.com>` }, { name: 'Subject', value: x.subject ?? `Subject ${id}` }] } })
  }
  const main = ctx.agents.ensureMain().id
  ctx.agents.update(main, { plugins: ['core', 'google'] })
  const connect = (id: string) => { accounts(ctx).put({ id, email: `${id}@example.com`, refresh: sealRefresh(ctx, 'r'), connectedAt: 1, color: 'blue' }); remember(ctx, id, `tok-${id}`, 3600) }
  connect('main')
  ctx.triggers.notifier = { push: async () => 'sent' }
  const told: Record<string, string[][]> = {}, texts: string[] = []
  ctx.loop.runIsolated = (async (o: { text: string; wrapAs: string }) => {
    texts.push(o.text)
    ;(told[o.wrapAs] ??= []).push([...o.text.matchAll(/"id":"(\w+)"/g)].map((x) => x[1]!))
    if (box.fails-- > 0) throw Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' })
    return ''
  }) as never
  const routine = (name = 'Mail', key?: string, agentId = main) => ctx.scheduler.create(agentId, { name, prompt: 'answer it', trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail', ...(key ? { key } : {}) } })
  const idle = () => waitFor(() => ctx.scheduler.list().every((r) => !ctx.triggers.busy(r.id)))
  const minute = async (k: number, signal = new AbortController().signal) => {
    ctx.triggers.now = () => T0 + k * MIN
    ctx.triggers.tickOnce()
    await gmailJob.run(ctx, signal)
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
  for (const expired of [HELD_MAX, 25]) await tt.test(`Google forgets the position ${expired === 25 ? 'of the account' : 'where it had to stop'}: it still gets all of its mail, and the others lose nothing`, async () => {
    let until = 0
    const t = inbox((model) => (/haiku/.test(model) ? 0 : until))
    try {
      const other = t.ctx.agents.create({ name: 'Other', plugins: ['core', 'google'], model: 'claude-haiku-4-5' })
      t.routine('Limited')
      t.routine('Free', undefined, other.id)
      await t.minute(0)
      until = Date.now() + DAY * MIN
      await t.arrive(1, 1, 25)
      t.box.expired = expired
      until = 0
      await t.minute(reset)
      if (expired === 25) t.box.expired = -1 // a new position, from now
      await t.minutes(reset + 1, 5)
      await t.arrive(reset + 6, 26, 1)
      assert.deepEqual(sorted(t.told.Limited), upTo(26))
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

test('more mail than the hourly limit of runs, with no outage: what is over it waits for room, it is not dropped', async (tt) => {
  const routineRows = (t: ReturnType<typeof inbox>, id: string) => listRuns(t.ctx, id).filter((x) => x.status === 'skipped').map((x) => x.summary)
  await tt.test('one mail a minute', async () => {
    const t = inbox(() => 0)
    try {
      const r = t.routine()
      await t.minute(0)
      for (let k = 1; k <= 45; k++) { t.mail.push({ id: `m${k}` }); await t.minute(k) }
      assert.deepEqual(t.told.Mail, upTo(MAX_RUNS_PER_HOUR).map((id) => [id]))
      await t.minutes(46, 25)
      assert.deepEqual(sorted(t.told.Mail), upTo(45))
      assert.deepEqual([routineRows(t, r.id), holdOf(t.ctx, r.id), t.ctx.inbox.list()], [[], undefined, []])
    } finally { t.cleanup() }
  })
  await tt.test('the last run of the hour fails on the network: its retry waits for room', async () => {
    const t = inbox(() => 0)
    try {
      t.ctx.triggers.retryMs = 1
      const r = t.routine()
      await t.minute(0)
      for (let k = 1; k <= MAX_RUNS_PER_HOUR; k++) {
        if (k === MAX_RUNS_PER_HOUR) t.box.fails = 1
        t.mail.push({ id: `m${k}` })
        await t.minute(k)
      }
      const last = `m${MAX_RUNS_PER_HOUR}`
      assert.equal(t.told.Mail!.length, MAX_RUNS_PER_HOUR)
      assert.equal(holdOf(t.ctx, r.id)!.events.length, 1)
      await t.minutes(MAX_RUNS_PER_HOUR + 1, 32)
      assert.deepEqual(t.told.Mail!.slice(MAX_RUNS_PER_HOUR - 1), [[last], [last]])
      assert.deepEqual([routineRows(t, r.id), holdOf(t.ctx, r.id), t.ctx.inbox.list()], [[], undefined, []])
    } finally { t.cleanup() }
  })
  await tt.test('the last run of the hour starts while mail in the queue is looked up again', async () => {
    const t = inbox(() => 0), { ctx } = t, google = ctx.plugins.get('google')!, was = google.eventsNow
    let end!: () => void, looked!: () => void
    const long = new Promise<void>((res) => { end = res }), look = new Promise<void>((res) => { looked = res })
    try {
      const r = t.routine()
      await t.minute(0)
      let k = 1
      for (; k <= MAX_RUNS_PER_HOUR - 2; k++) { t.mail.push({ id: `m${k}` }); await t.minute(k) }
      const run = ctx.loop.runIsolated
      ctx.loop.runIsolated = (async (o: never) => { ctx.loop.runIsolated = run; await long; return run(o) }) as never
      t.mail.push({ id: `m${k}` })
      const busy = t.minute(k++)
      await waitFor(() => ctx.triggers.busy(r.id))
      t.mail.push({ id: `m${k}` })
      await gmailJob.run(ctx, new AbortController().signal) // queued behind it
      let asked = 0
      google.eventsNow = async () => { asked++; await look; return {} }
      end()
      await busy
      await waitFor(() => asked === 1)
      t.mail.push({ id: `m${++k}` })
      await t.minute(k)
      assert.equal(t.told.Mail!.length, MAX_RUNS_PER_HOUR)
      looked()
      await t.minutes(k + 1, 35)
      assert.deepEqual(sorted(t.told.Mail), upTo(k))
      assert.deepEqual([routineRows(t, r.id), holdOf(ctx, r.id)], [[], undefined])
    } finally { end(); looked(); google.eventsNow = was; t.cleanup() }
  })
})

test('a routine that could not take its mail is refused again while it catches up: nothing counts as told', async (tt) => {
  await tt.test('its Bot has no computer time left', async () => {
    const t = inbox(() => 0)
    try {
      t.routine()
      await t.minute(0)
      t.ctx.usage.pause(t.main)
      const k = await t.arrive(1, 1, 45)
      assert.deepEqual(t.told, {})
      t.ctx.usage.clearPauses()
      await t.minutes(k, 6)
      assert.deepEqual(t.told.Mail, [upTo(10), upTo(20, 11), upTo(30, 21), upTo(40, 31), upTo(45, 41)])
    } finally { t.cleanup() }
  })
  await tt.test('its queue is full behind a long run', async () => {
    const t = inbox(() => 0), { ctx } = t, run = ctx.loop.runIsolated
    let end!: () => void
    const long = new Promise<void>((res) => { end = res })
    try {
      const r = t.routine()
      await t.minute(0)
      ctx.loop.runIsolated = (async (o: never) => { ctx.loop.runIsolated = run; await long; return run(o) }) as never
      for (let i = 1; i <= 28; i++) { t.mail.push({ id: `m${i}` }); await gmailJob.run(ctx, new AbortController().signal) }
      assert.equal(holdOf(ctx, r.id)!.events.length, 1 + PENDING_MAX)
      end()
      await t.idle()
      await t.minutes(1, 6)
      assert.deepEqual(sorted(t.told.Mail), upTo(28))
    } finally { end(); t.cleanup() }
  })
})

test('a pause keeps the mail a routine still had to catch up on; what comes during the pause is not for it', async (tt) => {
  for (const alone of [true, false]) await tt.test(`the owner pauses it during the outage${alone ? '' : ', and another routine keeps that account polled'}`, async () => {
    let until = 0
    const t = inbox((model) => (/haiku/.test(model) ? 0 : until)), { ctx } = t
    try {
      const r = t.routine()
      if (!alone) t.routine('Free', undefined, ctx.agents.create({ name: 'Other', plugins: ['core', 'google'], model: 'claude-haiku-4-5' }).id)
      await t.minute(0)
      until = Date.now() + DAY * MIN
      let k = await t.arrive(1, 1, 45)
      for (const from of [46, 49]) { // twice
        ctx.scheduler.update(r.id, { paused: true })
        k = await t.arrive(k, from, 2)
        ctx.scheduler.update(r.id, { paused: false })
        await t.minute(k++)
        k = await t.arrive(k, from + 2, 1)
      }
      until = 0
      await t.minutes(reset, 10)
      assert.deepEqual(sorted(t.told.Mail), [...upTo(45), 'm48', 'm51'])
      if (!alone) assert.deepEqual(sorted(t.told.Free), upTo(51))
      assert.deepEqual(cursors(ctx).get('main'), { id: 'main', historyId: '51' })
    } finally { t.cleanup() }
  })
  await tt.test('errors pause it while it catches up, and "Run now" turns it back on', async () => {
    const t = inbox(() => 0), { ctx } = t, run = ctx.loop.runIsolated
    try {
      const r = t.routine()
      await t.minute(0)
      ctx.usage.pause(t.main) // nothing is kept in the routine then, so its card has room for five failed runs
      await t.arrive(1, 1, 100)
      ctx.usage.clearPauses()
      ctx.loop.runIsolated = (async () => { throw new Error('the tool broke') }) as never
      await t.minutes(reset, 12)
      assert.equal(ctx.scheduler.get(r.id)!.state, 'paused')
      const left = cursors(ctx).get('main')!.behind![r.id]!
      assert.ok(left.length > 0 && left.at(-1) === 'm100')
      ctx.loop.runIsolated = run
      await ctx.inbox.act(`routine-fail:${r.id}:failed`, 'run', { owner: true })
      await t.idle()
      await t.minutes(reset + 12, 12)
      assert.equal(ctx.scheduler.get(r.id)!.state, 'active')
      assert.deepEqual(sorted(t.told.Mail), upTo(100))
    } finally { t.cleanup() }
  })
  await tt.test('one that is deleted, or no longer waits for this account, leaves nothing behind', async () => {
    const t = inbox(() => 0), { ctx } = t
    try {
      t.connect('work')
      const gone = t.routine('Gone'), moved = t.routine('Moved')
      await t.minute(0)
      ctx.usage.pause(t.main)
      await t.arrive(1, 1, 2)
      for (const r of [gone, moved]) ctx.scheduler.update(r.id, { paused: true })
      await t.minute(10)
      assert.deepEqual(cursors(ctx).get('main'), { id: 'main', behind: { [gone.id]: ['m1', 'm2'], [moved.id]: ['m1', 'm2'] } })
      ctx.scheduler.remove(gone.id)
      ctx.scheduler.update(moved.id, { trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail', key: '@work' } })
      await t.minute(11)
      assert.deepEqual(cursors(ctx).list(), [])
    } finally { t.cleanup() }
  })
})

test('Stop all while a poll reads mail: that mail is told once the routine is back on', async (tt) => {
  // `signal`: the job is aborted and the routine still on, as when the app closes.
  for (const how of ['Stop all', 'signal'] as const) for (const late of [false, true]) await tt.test(`${late ? 'catching up' : 'new mail'} (${how})`, async () => {
    let until = 0
    const t = inbox(() => until), { ctx } = t, count = late ? 45 : 3
    try {
      const r = t.routine()
      await t.minute(0)
      if (late) {
        until = Date.now() + DAY * MIN
        await t.arrive(1, 1, count)
        until = 0
      } else t.mail.push(...upTo(count).map((id) => ({ id })))
      const ac = new AbortController(), at = late ? 'm25' : 'm2'
      let stopped = false
      t.box.read = (id) => {
        if (id !== at || stopped) return
        stopped = true
        if (how === 'signal') return ac.abort()
        ctx.settings.setHalted(true)
        ctx.scheduler.update(r.id, { paused: true, pausedBy: 'halt' })
      }
      let k = reset
      while (!stopped) await t.minute(k++, ac.signal)
      assert.ok(!t.told.Mail?.flat().includes(at))
      if (how === 'Stop all') {
        ctx.settings.setHalted(false)
        await t.minutes(k, 2) // the app asks which routines to turn back on
        ctx.scheduler.update(r.id, { paused: false })
      }
      await t.minutes(k + 2, 8)
      assert.deepEqual(sorted(t.told.Mail), upTo(count))
    } finally { t.cleanup() }
  })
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

for (const count of [45, HELD_MAX]) test(`a run is going on while more mail ${count > HELD_MAX ? 'is caught up on' : 'comes'}: what it was told is still held, so a run that fails loses none`, async () => {
  let until = 0
  const t = inbox(() => until), { ctx } = t, run = ctx.loop.runIsolated
  let end!: () => void
  const long = new Promise<void>((res) => { end = res })
  try {
    const r = t.routine()
    await t.minute(0)
    until = Date.now() + DAY * MIN
    await t.arrive(1, 1, count)
    until = 0
    let first = ''
    ctx.loop.runIsolated = (async (o: { text: string }) => { ctx.loop.runIsolated = run; first = o.text; await long; throw new Error('the tool broke') }) as never
    ctx.triggers.now = () => Date.now() + reset * MIN
    await ctx.inbox.act('routine-fail:all:plan', 'run', { owner: true })
    for (let i = 1; i <= 5; i++) { t.mail.push({ id: `m${count + i}` }); await gmailJob.run(ctx, new AbortController().signal) }
    assert.ok(ctx.triggers.busy(r.id) && first.includes('"id":"m1"'))
    assert.deepEqual(sorted(holdOf(ctx, r.id)!.events.map((e) => [/"id":"(\w+)"/.exec(e.text)![1]!])), upTo(HELD_MAX))
    end()
    await t.idle()
    await t.minutes(reset + 1, 6)
    await ctx.inbox.act(`routine-fail:${r.id}:failed`, 'run', { owner: true })
    await t.idle()
    assert.deepEqual(sorted(t.told.Mail), upTo(count + 5))
    assert.deepEqual([holdOf(ctx, r.id), cursors(ctx).get('main')!.behind], [undefined, undefined])
  } finally { end(); t.cleanup() }
})

test('every run is refused after the reset: mail that waits stays where it is while a card has no room for it, and goes on after that', async () => {
  let until = 0
  const t = inbox(() => until), { ctx } = t, run = ctx.loop.runIsolated
  try {
    const r = t.routine()
    await t.minute(0)
    until = Date.now() + DAY * MIN
    const k = await t.arrive(1, 1, HELD_MAX)
    t.mail.push(...upTo(150, HELD_MAX + 1).map((id) => ({ id })))
    await t.minute(k)
    until = 0
    ctx.loop.runIsolated = (async () => { throw new ProviderError('OpenAI', 401, '{"error":"token_expired"}') }) as never
    await t.minutes(reset, HOUR)
    assert.equal(holdOf(ctx, r.id)!.events.length, HELD_MAX)
    assert.deepEqual(cursors(ctx).get('main')!.behind![r.id], upTo(150, HELD_MAX + 1))
    ctx.loop.runIsolated = run
    await t.minutes(reset + HOUR, 2)
    assert.equal(t.told.Mail, undefined) // the owner has the card
    await ctx.inbox.act('routine-fail:all:provider', 'run', { owner: true })
    await t.idle()
    await t.minutes(reset + 2 * HOUR, 15)
    assert.deepEqual(sorted(t.told.Mail), upTo(150))
    assert.deepEqual([holdOf(ctx, r.id), ctx.inbox.get('routine-fail:all:provider')], [undefined, undefined])
  } finally { t.cleanup() }
})

test('events a version before this one kept, still on their card: after the update new mail runs next to them and pushes none out', async (tt) => {
  const cards = (ctx: Ctx) => ctx.inbox.list().filter((i) => i.id.startsWith('routine-fail:')).map((i) => i.id.split(':').at(-1)).sort()
  /** The update: that version saved no card with an event. The rest is what the app does as it starts. */
  const update = async (ctx: Ctx, id: string) => {
    const h = holdOf(ctx, id)!
    ctx.store<Hold>('routinehold').put({ ...h, events: h.events.map(({ ref, label, text }) => ({ ref, label, text })) })
    ctx.triggers = Object.assign(new Triggers(ctx), { notifier: ctx.triggers.notifier })
    await ctx.plugins.get('routines')!.migrate!(ctx)
  }
  const limitCard = (ctx: Ctx, id: string) => flag(ctx, ctx.triggers.notifier, ctx.scheduler.get(id)!, 'budget', 'the spending cap was reached', 'This routine was skipped because its Bot hit a spending limit.')
  for (const on of ['provider', 'an error, and no computer time after it', 'a spending limit, while the routine was paused', 'the plan, with no run planned'] as const) await tt.test(on, async () => {
    const t = inbox(() => 0), { ctx } = t, run = ctx.loop.runIsolated
    try {
      const r = t.routine()
      await t.minute(0)
      ctx.loop.runIsolated = (async () => { throw on === 'provider' ? new ProviderError('OpenAI', 401, '{"error":"token_expired"}') : new Error('the tool broke') }) as never
      if (on !== 'provider') ctx.scheduler.put({ ...ctx.scheduler.get(r.id)!, errStreak: -100 } as never) // these are not about the pause after five errors
      const k = await t.arrive(1, 1, HELD_MAX)
      ctx.loop.runIsolated = run
      if (on === 'an error, and no computer time after it') flag(ctx, ctx.triggers.notifier, ctx.scheduler.get(r.id)!, 'paused', 'its computer time for today is used up', 'This Bot has used all of its computer minutes for today, so its routines wait until tomorrow.')
      if (on === 'a spending limit, while the routine was paused' || on === 'the plan, with no run planned') {
        ctx.inbox.retract(`routine-fail:${r.id}:failed`)
        if (on.startsWith('the plan')) flag(ctx, ctx.triggers.notifier, ctx.scheduler.get(r.id)!, 'plan', 'the Claude plan is out', 'The plan ran out partway through, so it was not run again by itself.')
        else { limitCard(ctx, r.id); ctx.scheduler.update(r.id, { paused: true }) }
      }
      await update(ctx, r.id)
      const card = { provider: 'provider', 'an error, and no computer time after it': 'failed', 'a spending limit, while the routine was paused': 'budget', 'the plan, with no run planned': 'cut' }[on]
      assert.ok(cards(ctx).includes(card))
      assert.deepEqual([...new Set(holdOf(ctx, r.id)!.events.map((e) => e.why))], [card])
      if (on.startsWith('a spending')) ctx.scheduler.update(r.id, { paused: false })
      await t.arrive(k + HOUR, HELD_MAX + 1, 25)
      assert.deepEqual([sorted(t.told.Mail), cursors(ctx).get('main')!.behind, cards(ctx)], [upTo(HELD_MAX + 25, HELD_MAX + 1), undefined, [card]])
      assert.deepEqual(sorted(holdOf(ctx, r.id)!.events.map((e) => [/"id":"(\w+)"/.exec(e.text)![1]!])), upTo(HELD_MAX))
      await ctx.inbox.act(`routine-fail:${on === 'provider' ? 'all' : r.id}:${card}`, 'run', { owner: true })
      await t.idle()
      await waitFor(() => !holdOf(ctx, r.id))
      assert.deepEqual([sorted(t.told.Mail), cards(ctx)], [upTo(HELD_MAX + 25), []])
    } finally { t.cleanup() }
  })
})

test('an account is taken from the Bot while more of its mail waits than was kept: the card says how much', async (tt) => {
  const NOT = 'This Bot may not use that Google account.', KEPT = ' Events that were kept do not run by themselves.'
  const waits = (n: number | string, where = ' in work@example.com') => `${NOT} Still waiting: ${n} emails${where}. They run if it may have them again before you press a button here.`
  /** `count` mails came in the work account, while the plan was out or the Bot had no computer time left. */
  const world = async (count: number, why: 'plan' | 'time' = 'plan', key?: string) => {
    let until = 0
    const t = inbox(() => until), { ctx } = t
    t.connect('work')
    const r = t.routine('Mail', key)
    await t.minute(0)
    if (why === 'plan') until = Date.now() + DAY * MIN
    else ctx.usage.pause(t.main)
    let k = 1
    for (let i = 1; i <= count; i++, k += 3) { t.mail.push({ id: `m${i}`, account: 'work', ...(key ? { labels: ['INBOX', key] } : {}) }); await t.minute(k) }
    return {
      ...t, r, k, card: `routine-fail:${r.id}:needs`, summary: () => ctx.inbox.get(`routine-fail:${r.id}:needs`)?.summary,
      take: () => prefs(ctx).put({ id: t.main, agentId: t.main, allowed: ['main'], default: null }), give: () => prefs(ctx).del(t.main),
      out: () => { until = Date.now() + 3 * DAY * MIN }, well: () => { until = 0; ctx.usage.clearPauses() }, rows: () => cursors(ctx).list().filter((c) => c.behind || c.barred),
    }
  }
  await tt.test('"Run now" runs what was kept and tells the Bot how many more there were', async () => {
    const t = await world(45), { ctx } = t
    try {
      t.take()
      await t.minutes(t.k, 3)
      assert.equal(t.summary(), waits(25))
      t.well()
      await t.minutes(reset, 5)
      assert.deepEqual([t.told.Mail, t.summary()?.startsWith(waits(25))], [undefined, true])
      t.mail.push({ id: 'n1' }) // mail of another account runs, and leaves the card
      await t.minute(reset + 5)
      assert.deepEqual([t.told.Mail, holdOf(ctx, t.r.id)!.events.length, t.summary()?.startsWith(waits(25))], [[['n1']], HELD_MAX + 1, true])
      await ctx.inbox.act(t.card, 'run', { owner: true })
      await t.idle()
      await t.minutes(reset + 6, 3)
      assert.deepEqual(sorted(t.told.Mail!.slice(1)), upTo(HELD_MAX))
      assert.equal(t.texts.join().split('25 emails this Bot may not read').length, 2)
      assert.deepEqual([holdOf(ctx, t.r.id), t.summary(), t.rows()], [undefined, undefined, []])
      t.give()
      await t.minutes(reset + 10, 3)
      assert.equal(t.told.Mail!.flat().length, HELD_MAX + 1)
    } finally { t.cleanup() }
  })
  for (const when of ['before the reset', 'after the reset', 'after a restart'] as const) await tt.test(`given back ${when}: every mail is told, once`, async () => {
    const t = await world(45), { ctx } = t
    try {
      t.take()
      await t.minutes(t.k, 2)
      if (when !== 'before the reset') { t.well(); await t.minutes(reset, 2) }
      if (when === 'after a restart') ctx.triggers = Object.assign(new Triggers(ctx), { notifier: ctx.triggers.notifier })
      t.give()
      t.well()
      await t.minutes(reset + 2, 2)
      if (when !== 'before the reset') await ctx.inbox.act(t.card, 'run', { owner: true }) // for the ones that were kept
      await t.minutes(reset + 4, 8)
      assert.deepEqual(sorted(t.told.Mail), upTo(45))
      assert.doesNotMatch(t.texts.join(), /may not read/)
      assert.deepEqual([holdOf(ctx, t.r.id), t.summary(), t.rows()], [undefined, undefined, []])
    } finally { t.cleanup() }
  })
  await tt.test('nothing was kept (no computer time): the card is about all of them, and goes when the account is given back', async () => {
    const t = await world(12, 'time')
    try {
      t.take()
      await t.minutes(t.k, 2)
      assert.equal(t.summary(), waits(12))
      t.give()
      t.well()
      await t.minutes(t.k + 2, 4)
      assert.deepEqual([t.told.Mail, t.summary(), t.rows()], [[upTo(10), ['m11', 'm12']], undefined, []])
    } finally { t.cleanup() }
  })
  await tt.test('"Dismiss" lets them go', async () => {
    const t = await world(12, 'time', 'IMPORTANT')
    try {
      t.take()
      await t.minutes(t.k, 2)
      assert.equal(t.summary(), waits('up to 12')) // the label is not looked up for mail the Bot may not have
      await t.ctx.inbox.act(t.card, 'dismiss', { owner: true })
      await t.minutes(t.k + 2, 2)
      assert.deepEqual([holdOf(t.ctx, t.r.id), t.summary(), t.rows()], [undefined, undefined, []])
      t.give()
      t.well()
      await t.minutes(t.k + 4, 3)
      assert.equal(t.told.Mail, undefined)
    } finally { t.cleanup() }
  })
  await tt.test('the account is disconnected from Tabs', async () => {
    const t = await world(12, 'time')
    try {
      await removeAccount(t.ctx, accounts(t.ctx).get('work')!)
      await t.minutes(t.k, 2)
      assert.equal(t.summary(), waits(12, ''))
      t.connect('work') // the same account signs in again
      t.well()
      await t.minutes(t.k + 2, 4)
      assert.deepEqual([t.told.Mail, t.summary(), t.rows()], [[upTo(10), ['m11', 'm12']], undefined, []])
    } finally { t.cleanup() }
  })
  for (const [count, why, press] of [[12, 'time', 'run'], [12, 'time', 'dismiss'], [45, 'plan', 'run'], [45, 'plan', 'dismiss']] as const) await tt.test(`${count} mails, given back less than a minute before "${press === 'run' ? 'Run now' : 'Dismiss'}": the ones only counted are told`, async () => {
    const t = await world(count, why), { ctx } = t
    try {
      t.take()
      await t.minutes(t.k, 2)
      t.well()
      if (why === 'plan') await t.minutes(reset, 2)
      const kept = why === 'plan' ? HELD_MAX : 0
      assert.ok(t.summary()?.startsWith(waits(count - kept)))
      t.give()
      await ctx.inbox.act(t.card, press, { owner: true })
      await t.idle()
      if (press === 'run' && kept) assert.deepEqual(sorted(t.told.Mail), upTo(kept))
      else assert.equal(t.told.Mail, undefined) // no run for nothing
      await t.minutes(reset + 2, 6)
      assert.deepEqual(sorted(t.told.Mail), press === 'run' ? upTo(count) : upTo(count, kept + 1))
      assert.doesNotMatch(t.texts.join(), /may not read/)
      assert.deepEqual([holdOf(ctx, t.r.id), t.summary(), t.rows()], [undefined, undefined, []])
    } finally { t.cleanup() }
  })
  await tt.test('given back and "Run now" while a poll reads mail of that account for another Bot', async () => {
    const t = await world(12, 'time'), { ctx } = t
    try {
      t.take()
      t.routine('Other', undefined, ctx.agents.create({ name: 'O', plugins: ['core', 'google'], model: 'claude-haiku-4-5' }).id)
      await t.minutes(t.k, 2)
      t.well()
      let pressed: Promise<unknown> | undefined
      t.box.read = () => { if (!pressed) { t.give(); pressed = ctx.inbox.act(t.card, 'run', { owner: true }) } }
      t.mail.push({ id: 'n1', account: 'work' })
      await t.minute(t.k + 2)
      await pressed
      t.box.read = () => {}
      await t.minutes(t.k + 3, 4)
      assert.deepEqual([sorted(t.told.Mail).filter((x) => x !== 'n1'), t.told.Other], [upTo(12), [['n1']]])
      assert.deepEqual([t.summary(), t.rows()], [undefined, []])
    } finally { t.cleanup() }
  })
  await tt.test('the plan runs out in the run after "Run now", and it is given back just before the reset', async () => {
    const t = await world(12, 'time'), { ctx } = t, run = ctx.loop.runIsolated
    try {
      t.take()
      await t.minutes(t.k, 2)
      t.well()
      const now = ctx.triggers.now()
      ctx.loop.runIsolated = (async () => { ctx.loop.runIsolated = run; throw new PlanStop('out', 'plan_limit', now + 10 * MIN) }) as never
      await ctx.inbox.act(t.card, 'run', { owner: true })
      await t.idle()
      await t.minute(t.k + 3)
      t.give()
      ctx.triggers.now = () => now + 15 * MIN
      ctx.triggers.tickOnce() // before the next poll
      await waitFor(() => !holdOf(ctx, t.r.id))
      await t.minutes(t.k + 18, 4)
      assert.deepEqual(t.told.Mail, [upTo(10), ['m11', 'm12']])
      assert.doesNotMatch(JSON.stringify(listRuns(ctx, t.r.id)), /cancelled or moved/)
      assert.deepEqual([holdOf(ctx, t.r.id), ctx.inbox.list().filter((i) => i.id.startsWith('routine-fail:')), t.rows()], [undefined, [], []])
    } finally { t.cleanup() }
  })
  for (const where of ['the card of another run', 'the routine'] as const) await tt.test(`"Run now" on ${where} leaves the card that counts them`, async () => {
    const t = await world(12, 'time'), { ctx } = t, run = ctx.loop.runIsolated
    try {
      t.take()
      await t.minutes(t.k, 2)
      t.well()
      ctx.loop.runIsolated = (async () => { ctx.loop.runIsolated = run; throw new Error('the tool broke') }) as never
      t.mail.push({ id: 'n1' })
      await t.minute(t.k + 2)
      if (where === 'the routine') ctx.scheduler.runNow(t.r.id)
      else await ctx.inbox.act(`routine-fail:${t.r.id}:failed`, 'run', { owner: true })
      await t.idle()
      await t.minutes(t.k + 3, 2)
      assert.deepEqual([t.told.Mail, t.summary(), ctx.inbox.get(`routine-fail:${t.r.id}:failed`)], [[['n1']], waits(12), undefined])
      t.give()
      await t.minutes(t.k + 5, 4)
      assert.deepEqual([t.told.Mail!.slice(1), t.summary(), t.rows()], [[upTo(10), ['m11', 'm12']], undefined, []])
    } finally { t.cleanup() }
  })
  for (const no of ['the plan is out', 'no computer time', '30 runs in the last hour', 'Google is signed out'] as const) for (const count of [12, 45]) await tt.test(`"Run now" is refused (${no}): the card still says how many (${count} mails)`, async () => {
    const t = await world(count, count === 12 ? 'time' : 'plan'), { ctx } = t
    try {
      t.take()
      await t.minutes(t.k, 2)
      t.well()
      await t.minutes(reset, 2)
      const signedIn = (yes: boolean) => { for (const a of accounts(ctx).list()) accounts(ctx).put({ ...a, invalid: !yes }) }
      if (no === 'the plan is out') t.out()
      else if (no === 'no computer time') ctx.usage.pause(t.main)
      else if (no === 'Google is signed out') signedIn(false)
      else for (let i = 0; i < MAX_RUNS_PER_HOUR; i++) { t.mail.push({ id: `n${i}` }); await t.minute(reset + 2) }
      await assert.rejects(ctx.inbox.act(t.card, 'run', { owner: true }), { status: 409 })
      assert.ok(t.summary()?.includes(`Still waiting: ${count === 12 ? 12 : 25} emails in work@example.com.`))
      assert.equal(!!ctx.inbox.get('routine-fail:all:plan'), no === 'the plan is out' && count === 45) // it promises a run: only for what was kept
      t.well()
      signedIn(true)
      t.give()
      await t.minutes(reset + 2 * HOUR, 2)
      for (const c of ctx.inbox.list().filter((i) => i.id.startsWith('routine-fail:'))) await ctx.inbox.act(c.id, 'run', { owner: true })
      await t.idle()
      await t.minutes(reset + 2 * HOUR + 2, 6)
      assert.deepEqual(sorted(t.told.Mail).filter((x) => x.startsWith('m')), upTo(count))
      assert.doesNotMatch(t.texts.join(), /may not read/)
    } finally { t.cleanup() }
  })
  await tt.test('"Run now" on the routine during a run with no event: one more follows, as without that card', async () => {
    const t = await world(12, 'time'), { ctx } = t, run = ctx.loop.runIsolated
    let end!: () => void
    const long = new Promise<void>((res) => { end = res })
    try {
      t.take()
      await t.minutes(t.k, 2)
      t.well()
      ctx.loop.runIsolated = (async (o: never) => { ctx.loop.runIsolated = run; await long; return run(o) }) as never
      ctx.scheduler.runNow(t.r.id)
      ctx.scheduler.runNow(t.r.id)
      end()
      await waitFor(() => t.told.Mail?.length === 2)
      await t.idle()
      assert.deepEqual([t.told.Mail, t.summary()], [[[], []], waits(12)])
    } finally { end(); t.cleanup() }
  })
  await tt.test('errors paused the routine and "Run now" has nothing to run: a card still says it is paused', async () => {
    const t = await world(12, 'time'), { ctx } = t
    try {
      t.take()
      await t.minutes(t.k, 2)
      ctx.scheduler.put({ ...ctx.scheduler.get(t.r.id)!, state: 'paused', paused: true, pausedBy: 'errors' })
      ctx.triggers.syncPaused(t.r.id)
      t.give()
      t.well()
      ctx.inbox.retract(`routine-fail:${t.r.id}:off`)
      await ctx.inbox.act(t.card, 'run', { owner: true })
      assert.deepEqual([t.told.Mail, ctx.inbox.get(`routine-fail:${t.r.id}:off`)?.title], [undefined, 'Mail is still paused'])
      ctx.scheduler.update(t.r.id, { paused: false })
      await t.minutes(t.k + 2, 3)
      assert.deepEqual(t.told.Mail, [upTo(10), ['m11', 'm12']])
    } finally { t.cleanup() }
  })
  await tt.test('mail of an account it still has waits because that card is full: the card says so, for as long as it is', async () => {
    const OTHERS = "This routine's other events wait until you press a button here. "
    const t = await world(22), { ctx } = t
    try {
      t.mail.push({ id: 'n1' }, { id: 'n2' })
      await t.minute(t.k)
      t.take()
      await t.minutes(t.k + 1, 2)
      assert.equal(t.summary(), waits(2)) // the plan's reset makes room
      t.well()
      await t.minutes(reset, 5)
      assert.deepEqual([t.told.Mail, t.summary()?.startsWith(OTHERS + waits(2) + KEPT)], [undefined, true])
      ctx.scheduler.runNow(t.r.id) // takes what was kept, not what is counted
      await t.idle()
      await t.minutes(reset + 5, 2)
      assert.deepEqual(t.told.Mail!.flat().sort(), [...upTo(HELD_MAX), 'n1', 'n2'].sort())
      assert.ok(t.summary()?.startsWith(waits(2)) && !t.summary()!.includes(KEPT))
    } finally { t.cleanup() }
  })
  await tt.test('given back while the card also has mail that was kept: it stops counting what was told and says the kept ones need a press', async () => {
    let until = 0
    const t = inbox(() => until), { ctx } = t
    t.connect('work')
    const r = t.routine(), card = `routine-fail:${r.id}:needs`, summary = () => ctx.inbox.get(card)?.summary.replace(/ \(\d+ times in a row\)$/, '')
    try {
      await t.minute(0)
      until = Date.now() + DAY * MIN
      let k = 1
      for (let i = 1; i <= 35; i++, k += 3) { t.mail.push({ id: `m${i}`, account: i <= HELD_MAX && i % 2 ? 'main' : 'work' }); await t.minute(k) }
      prefs(ctx).put({ id: t.main, agentId: t.main, allowed: ['main'], default: null })
      await t.minutes(k, 2)
      until = 0
      await t.minutes(reset, 4)
      assert.equal(t.told.Mail!.flat().length, 10)
      assert.equal(summary(), waits(15) + KEPT)
      prefs(ctx).del(t.main)
      await t.minutes(reset + 4, 6)
      assert.equal(t.told.Mail!.flat().length, 25)
      assert.equal(summary(), NOT + KEPT)
      await ctx.inbox.act(card, 'run', { owner: true })
      await t.idle()
      assert.deepEqual([sorted(t.told.Mail), summary(), holdOf(ctx, r.id)], [upTo(35), undefined, undefined])
    } finally { t.cleanup() }
  })
  /** 12 mails wait in the work account and 5 at home; the Bot has neither any more. */
  const two = async () => {
    const t = await world(12, 'time'), { ctx } = t
    t.connect('home')
    t.mail.push({ id: 'x' })
    await t.minute(t.k)
    for (let i = 1; i <= 5; i++) { t.mail.push({ id: `m${12 + i}`, account: 'home' }); await t.minute(t.k + i) }
    t.take()
    await t.minutes(t.k + 6, 2)
    return { ...t, now: t.k + 8, some: (...allowed: string[]) => prefs(ctx).put({ id: t.main, agentId: t.main, allowed: ['main', ...allowed], default: null }), says: () => t.summary()?.replace(/ \(\d+ times in a row\)$/, '') }
  }
  const both = `${NOT} Still waiting: 12 emails in work@example.com, 5 emails in home@example.com. They run if it may have them again before you press a button here.`
  await tt.test('two accounts are taken and one is given back: the card counts the other one only', async () => {
    const t = await two()
    try {
      assert.equal(t.says(), both)
      t.well()
      t.some('work')
      await t.minutes(t.now, 5)
      assert.deepEqual([sorted(t.told.Mail).filter((x) => x !== 'x'), t.says()], [upTo(12), waits(5, ' in home@example.com')])
      t.some('work', 'home')
      await t.minutes(t.now + 5, 3)
      assert.deepEqual([sorted(t.told.Mail).filter((x) => x !== 'x'), t.summary(), t.rows()], [upTo(17), undefined, []])
    } finally { t.cleanup() }
  })
  await tt.test('one of two is given back just before a "Run now" that is refused: the card is right at once', async () => {
    const t = await two()
    try {
      t.some('work')
      await assert.rejects(t.ctx.inbox.act(t.card, 'run', { owner: true }), { status: 409 }) // still no computer time
      assert.equal(t.says(), waits(5, ' in home@example.com'))
      t.well()
      await t.minutes(t.now, 4)
      assert.deepEqual([sorted(t.told.Mail).filter((x) => x !== 'x'), t.says()], [upTo(12), waits(5, ' in home@example.com')])
    } finally { t.cleanup() }
  })
  await tt.test('a text too long for a card is cut: it is not written again every minute, and is whole once it is shorter', async () => {
    const t = await world(0, 'time'), { ctx } = t, long = 'w'.repeat(180)
    try {
      for (const id of [long, 'home']) t.connect(id)
      await t.minute(1)
      t.mail.push({ id: 'm1', account: long }, { id: 'm2', account: 'home' })
      await t.minute(2)
      t.take()
      await t.minutes(3, 2)
      const seq = () => (ctx.db.prepare("SELECT max(updated_seq) AS n FROM entries WHERE kind='widget'").get() as { n: number }).n, was = seq()
      assert.ok(t.summary()!.endsWith('…'))
      await t.minutes(5, 3)
      assert.equal(seq(), was)
      prefs(ctx).put({ id: t.main, agentId: t.main, allowed: ['main', long], default: null })
      await t.minutes(8, 1)
      assert.equal(t.summary(), waits(1, ' in home@example.com').replace('emails', 'email'))
    } finally { t.cleanup() }
  })
  await tt.test('mail of an account it still has waits because another card is full: this one does not say that a press here helps', async () => {
    const t = await world(0), { ctx } = t, run = ctx.loop.runIsolated
    try {
      t.well()
      ctx.loop.runIsolated = (async () => { throw new ProviderError('OpenAI', 401, '{"error":"token_expired"}') }) as never
      let k = await t.arrive(1, 1, HELD_MAX)
      ctx.loop.runIsolated = run
      ctx.usage.pause(t.main)
      t.mail.push({ id: 'w1', account: 'work' }, { id: 'n1' })
      await t.minute(k++)
      t.take()
      await t.minute(k)
      t.well()
      await t.minutes(k + HOUR, 3)
      assert.deepEqual([t.told.Mail, cursors(ctx).get('main')!.behind![t.r.id], t.summary()], [undefined, ['n1'], `${NOT} Still waiting: 1 email in work@example.com. They run if it may have them again before you press a button here.`])
      await ctx.inbox.act(t.card, 'dismiss', { owner: true })
      await t.minutes(k + HOUR + 3, 2)
      assert.equal(t.told.Mail, undefined) // the card with the 20 has the room
      await ctx.inbox.act('routine-fail:all:provider', 'dismiss', { owner: true })
      await t.minutes(k + HOUR + 5, 2)
      assert.deepEqual(t.told.Mail, [['n1']])
    } finally { t.cleanup() }
  })
  for (const late of [true, false]) await tt.test(`it is taken while that mail is read (${late ? 'catching up' : 'new mail'})`, async () => {
    const t = await world(late ? 12 : 0, 'time')
    try {
      t.well()
      t.mail.push(...upTo(15, late ? 13 : 1).map((id) => ({ id, account: 'work' })))
      t.box.read = (id) => { if (id === 'm5') t.take() }
      await t.minutes(t.k, 2)
      t.box.read = () => {}
      assert.deepEqual([t.told.Mail, t.summary()], [undefined, waits(15)])
      t.give()
      await t.minutes(t.k + 2, 4)
      assert.deepEqual(sorted(t.told.Mail), upTo(15))
    } finally { t.cleanup() }
  })
})

test('one mail with a very long subject or sender takes no other mail out of the text, and each text is whole', async (tt) => {
  const long: Omit<Mail, 'id'> = { subject: 'x'.repeat(6000), from: `${'Sam '.repeat(1500)}<sam@example.com>` }
  const whole = (texts: string[]) => {
    for (const x of texts) for (const line of x.split('\n').filter((l) => l.startsWith('{"account"'))) JSON.parse(line)
  }
  await tt.test('among mail that waited', async () => {
    let until = 0
    const t = inbox(() => until)
    try {
      t.routine()
      await t.minute(0)
      until = Date.now() + DAY * MIN
      for (let i = 1, k = 1; i <= 45; i++, k += 3) { t.mail.push({ id: `m${i}`, ...(i === 23 ? long : {}) }); await t.minute(k) }
      until = 0
      await t.minutes(reset, 10)
      assert.deepEqual(sorted(t.told.Mail), upTo(45))
      assert.match(t.texts.join(), /Sam[^"<]{0,100} <sam@example\.com>/) // the address is still there
      whole(t.texts)
    } finally { t.cleanup() }
  })
  for (const count of [10, 13]) await tt.test(`${count} long ones within a minute`, async () => {
    const t = inbox(() => 0)
    try {
      const r = t.routine()
      await t.minute(0)
      t.mail.push(...upTo(count).map((id) => ({ id, subject: '"'.repeat(6000), snippet: '\\'.repeat(400) }))) // twice as long once it is written as JSON
      await t.minutes(1, 3)
      assert.deepEqual(sorted(t.told.Mail), upTo(10))
      assert.equal(/and 3 more/.test(t.texts[0]!), count > 10)
      whole(t.texts)
      assert.deepEqual([holdOf(t.ctx, r.id), cursors(t.ctx).get('main')], [undefined, { id: 'main', historyId: String(count) }])
    } finally { t.cleanup() }
  })
})
