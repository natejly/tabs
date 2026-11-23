import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Routine } from '@boathouse/protocol'
import { saveCheckpoint } from '../../checkpoint.js'
import { createCtx, recover, type Ctx } from '../../ctx.js'
import { loadConfig } from '../../config.js'
import { kvGet } from '../../db.js'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { Nudge } from '../proactive/state.js'
import { BRIEF_NAME, FEED, gather } from './brief.js'
import { sources, tick, type Config, type Ev } from './briefings.js'

const MIN = 60_000, HOUR = 3_600_000, DAY = 24 * HOUR
// 2030-01-10 (a Thursday) 08:00 UTC: far from "now", so once-routines and nudges are deterministic.
const NOW = Date.UTC(2030, 0, 10, 8, 0)
const H = { authorization: 'Bearer tok' }
const ev = (title: string, at: number, o: Partial<Ev> = {}): Ev => ({ id: title, title, start: at, end: at + HOUR, allDay: false, declined: false, attendees: [], ...o })
const briefs = (ctx: Ctx) => ctx.scheduler.list().filter((r) => r.feed === FEED)
const booted = async () => (await import('./index.js')).default.booted!

async function withCtx(fn: (c: { ctx: Ctx; claude: FakeClaude; main: string; root: string }) => Promise<void>, script: ConstructorParameters<typeof FakeClaude>[0] = []) {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude, new FakeBox())
  m.ctx.settings.put({ timezone: 'UTC' }, 'owner')
  const real = { ...sources }
  sources.events = async () => []
  sources.mail = async () => undefined
  sources.connected = () => ({ calendar: true, gmail: true })
  try { await fn({ ctx: m.ctx, claude, main: m.ctx.agents.ensureMain().id, root: m.root }) } finally { Object.assign(sources, real); m.cleanup() }
}
const oldConfig = (ctx: Ctx, morning: Record<string, unknown> | undefined, agentId: string | null = null) =>
  ctx.store('briefings_config').put({ id: 'main', agentId, ...(morning ? { morning } : {}), meetings: { enabled: false, leadMinutes: 10, notify: false, related: true } })
const SECTIONS = { calendar: true, email: true, tasks: true, routines: true, inbox: true }

test('fresh data root: recover seeds exactly one brief routine, on the main Bot only, visible through the routines API', async () => {
  await withCtx(async ({ ctx, main }) => {
    const other = ctx.agents.create({ name: 'Scout' })
    await recover(ctx)
    assert.equal(briefs(ctx).length, 1)
    const app = createApp(ctx, 'tok')
    const list = async (id: string) => (await (await app.request(`/api/routines?agentId=${id}`, { headers: H })).json()) as Routine[]
    const mine = await list(main)
    assert.equal(mine.length, 1)
    assert.equal(mine[0]!.name, BRIEF_NAME)
    assert.equal(mine[0]!.trigger.kind === 'cron' && mine[0]!.trigger.cron, '0 8 * * *')
    assert.equal(mine[0]!.timezone, 'UTC')
    assert.equal(mine[0]!.state, 'active')
    assert.equal('feed' in mine[0]!, false) // server-only
    assert.deepEqual(await list(other.id), [])
    assert.equal(ctx.tx.page(main).filter((e) => e.body.kind === 'routine_event').length, 0) // seeding is silent
  })
})

test('delete stays deleted, pause stays paused, across restarts of the same data root', async () => {
  await withCtx(async ({ ctx, root, main }) => {
    await recover(ctx)
    const [r] = briefs(ctx)
    ctx.scheduler.update(r!.id, { paused: true })
    const boot2 = async () => { const c = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, root), slotDefaults: { sandbox: 'fake', retrieval: 'keyword' } }); await recover(c); return c }
    ctx.scheduler.stop(); ctx.plugins.stop(); ctx.db.close()
    const c2 = await boot2()
    try {
      assert.equal(briefs(c2).length, 1)
      assert.equal(briefs(c2)[0]!.state, 'paused') // a restart never re-enables it
      assert.equal(briefs(c2)[0]!.agentId, main)
      c2.scheduler.remove(r!.id)
      c2.scheduler.stop(); c2.plugins.stop(); c2.db.close()
      const c3 = await boot2()
      try { assert.equal(briefs(c3).length, 0, 'deleted means gone for good'); assert.ok(kvGet(c3.db, 'briefings:brief-seeded')) } finally { c3.scheduler.stop(); c3.plugins.stop(); c3.db.close() }
    } catch (e) { throw e }
    // withCtx's cleanup closes the first (already closed) db again: harmless.
  })
})

test('migration: brief on at the default time, custom time with weekdays, sections and notify, off, and another target Bot', async () => {
  const seeded = async (morning: Record<string, unknown> | undefined, target?: (c: Ctx) => string) => {
    let out: { r: Routine; prompt: string; paused: boolean; count: number; notices: string[]; main: string } | undefined
    await withCtx(async ({ ctx, main }) => {
      ctx.agents.create({ name: 'Scout' })
      oldConfig(ctx, morning, target?.(ctx) ?? null)
      ;(await booted())(ctx)
      const [r] = briefs(ctx)
      ;(await booted())(ctx) // idempotent: a second boot adds nothing
      out = { r: r!, prompt: r!.prompt, paused: r!.state === 'paused', count: briefs(ctx).length, notices: ctx.tx.page(main).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : [])), main }
      assert.equal(r!.agentId, main)
      assert.deepEqual(ctx.scheduler.list().filter((x) => x.agentId !== main), [])
    })
    return out!
  }
  const on = await seeded({ enabled: true, time: '08:00', weekdaysOnly: false, notify: false, sections: SECTIONS })
  assert.equal(on.count, 1); assert.equal(on.paused, false); assert.equal(on.r.cron, '0 8 * * *')
  assert.doesNotMatch(on.prompt, /turned these off|notify true/)

  const custom = await seeded({ enabled: true, time: '06:45', weekdaysOnly: true, notify: true, sections: { ...SECTIONS, email: false, calendar: false } })
  assert.equal(custom.count, 1); assert.equal(custom.r.cron, '45 6 * * 1-5'); assert.equal(custom.r.timezone, 'UTC')
  assert.match(custom.prompt, /leave them out[^\n]*Today, Coming up, Email/)
  assert.match(custom.prompt, /notify true/)

  const off = await seeded({ enabled: false, time: '09:30', weekdaysOnly: false, notify: false, sections: SECTIONS })
  assert.equal(off.count, 1); assert.equal(off.paused, true); assert.equal(off.r.cron, '30 9 * * *') // kept for the owner to turn on

  const moved = await seeded({ enabled: true, time: '08:00', weekdaysOnly: false, notify: false, sections: SECTIONS }, (c) => c.agents.list().find((a) => a.name === 'Scout')!.id)
  assert.equal(moved.count, 1)
  assert.match(moved.notices.join('\n'), /used to post in Scout/)
})

test('migration: the old built-in morning path is gone, so nothing is delivered twice', async () => {
  await withCtx(async ({ ctx, main }) => {
    oldConfig(ctx, { enabled: true, time: '08:00', weekdaysOnly: false, notify: false, sections: SECTIONS })
    sources.events = async () => [ev('Standup', NOW + 10 * MIN)]
    sources.mail = async () => ({ count: 3, recent: [{ from: 'Ann', subject: 'Hi' }] })
    await tick(ctx, NOW + 5 * MIN, { fetchedAt: 0, events: [] })
    assert.equal(ctx.tx.page(main).filter((e) => e.body.kind === 'assistant_text').length, 0)
    assert.equal(ctx.inbox.list().filter((i) => i.id.startsWith('proactive:digest:')).length, 0)
  })
})

const nudge = (agentId: string, o: Partial<Nudge>): Nudge => ({ id: 'nudge:x', agentId, kind: 'waiting', source: 'gmail', title: 't', why: 'w', next: 'n', at: NOW, fp: '', status: 'open', near: false, firstSeenAt: NOW, surfacedAt: NOW, updatedAt: NOW, ...o })

async function fixture(ctx: Ctx, main: string): Promise<Routine> {
  sources.events = async () => [
    ev('Standup', NOW + 90 * MIN, { location: 'Room 4', link: 'https://meet.google.com/abc', attendees: ['Ann', 'Bob'], htmlLink: 'https://calendar.google.com/e/1' }),
    ev('Offsite', NOW - 8 * HOUR, { allDay: true, end: undefined }),
    ev('Declined thing', NOW + 2 * HOUR, { declined: true }),
    ev('Tax filing due', NOW + 2 * DAY, { htmlLink: 'https://calendar.google.com/e/2' }),
    ev('Lunch with Sam', NOW + 2 * DAY + HOUR),
  ]
  sources.mail = async () => ({ count: 2, recent: [{ from: 'Eve', subject: 'Contract to sign', threadId: 't9', link: 'https://mail.google.com/m/t9' }, { from: 'Ann', subject: 'Budget', threadId: 't1' }] })
  const n = ctx.store<Nudge>('nudges')
  n.put(nudge(main, { id: 'nudge:gmail:1', title: 'Ann is waiting on you: Budget', why: 'Ann asked and the thread is unanswered', threadId: 't1', link: 'https://mail.google.com/m/t1' }))
  n.put(nudge(main, { id: 'nudge:gtask:1', kind: 'deadline', source: 'gtasks', title: 'File expenses', why: 'A task is due', deadline: NOW + DAY }))
  n.put(nudge(main, { id: 'nudge:muted', status: 'muted', title: 'Muted thing' }))
  ctx.tasks.start(main, 'subagent', 'Research flights')
  ctx.inbox.publish({ id: 'q1', pluginId: 'core', agentId: main, kind: 'question', title: 'Which branch?', summary: 's', actionable: true, href: `chat/${main}` })
  ctx.inbox.publish({ id: 'info1', pluginId: 'core', agentId: main, kind: 'info', title: 'FYI only', summary: 's', actionable: false, href: `chat/${main}` })
  saveCheckpoint(ctx.db, main, { sessionId: ctx.agents.get(main)!.currentSessionId, source: 'user', todos: [{ id: 's1', content: 'Book the venue', status: 'in_progress', dependsOn: [] }, { id: 's2', content: 'Done already', status: 'completed', dependsOn: [] }], effects: [] })
  ctx.scheduler.create(main, { name: 'Remind: call the dentist', prompt: 'Reminder', reminder: 'Call the dentist.', trigger: { kind: 'once', at: NOW + 4 * HOUR } })
  ctx.scheduler.create(main, { name: 'Watch the parcel', prompt: 'check', trigger: { kind: 'webhook' }, until: true })
  ctx.scheduler.create(main, { name: 'Evening review', prompt: 'x', trigger: { kind: 'once', at: NOW + 10 * HOUR } })
  ctx.scheduler.create(main, { name: 'Next week thing', prompt: 'x', reminder: 'Far away.', trigger: { kind: 'once', at: NOW + 9 * DAY } })
  return ctx.scheduler.create(main, { name: BRIEF_NAME, prompt: 'p', feed: FEED, cron: '0 8 * * *' })
}

test('content: every section carries its items; muted, declined, informational and far-off things stay out', async () => {
  await withCtx(async ({ ctx, main }) => {
    const self = await fixture(ctx, main)
    const out = (await gather(ctx, self, NOW))!
    console.log(`----- sample brief data -----\n${out}\n-----------------------------`)
    const sec = (name: string) => out.split(/^## /m).find((s) => s.startsWith(`${name}\n`)) ?? ''
    assert.deepEqual([...out.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['Today', 'Coming up', 'Email', 'To do', 'Reminders'])
    const today = sec('Today')
    assert.match(today, /09:30-10:30 Standup at Room 4 \[video call\] with 2 people \(link: https:\/\/calendar\.google\.com\/e\/1\)/)
    assert.match(today, /all day Offsite/)
    assert.doesNotMatch(today, /Declined|Tax filing|Lunch/)
    const up = sec('Coming up')
    assert.match(up, /Sat, Jan 12: Tax filing due/)
    assert.match(up, /Fri, Jan 11: File expenses \(A task is due\)/)
    assert.doesNotMatch(up, /Lunch with Sam|Muted/)
    assert.ok(up.indexOf('File expenses') < up.indexOf('Tax filing'), 'soonest first')
    const email = sec('Email')
    assert.match(email, /Ann is waiting on you: Budget \(Ann asked/)
    assert.match(email, /Eve: Contract to sign \(unread, marked important\) \(link: https:\/\/mail\.google\.com\/m\/t9\)/)
    assert.equal((email.match(/Budget/g) ?? []).length, 1, 'a thread already flagged is not listed twice')
    const todo = sec('To do')
    assert.match(todo, /Waiting on you, Which branch\? \(question\)/)
    assert.match(todo, /Book the venue \(in progress\)/)
    assert.match(todo, /Research flights \(running\)/)
    assert.doesNotMatch(todo, /FYI only|Done already/)
    const rem = sec('Reminders')
    assert.match(rem, /12:00 Call the dentist\./)
    assert.match(rem, /Watching: Watch the parcel/)
    assert.match(rem, /Also scheduled today: Evening review 18:00/)
    assert.doesNotMatch(rem, /Far away|Daily brief/)
    assert.doesNotMatch(out, /## Note/)
  })
})

test('content: an empty or unconnected source drops its section; a quiet connected day is null; the connect hint shows once', async () => {
  await withCtx(async ({ ctx, main }) => {
    const self = ctx.scheduler.create(main, { name: BRIEF_NAME, prompt: 'p', feed: FEED, cron: '0 8 * * *' })
    assert.equal(await gather(ctx, self, NOW), null) // connected, nothing to say
    sources.events = async () => [ev('Dentist', NOW + HOUR)]
    const only = (await gather(ctx, self, NOW))!
    assert.deepEqual([...only.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['Today'])
    sources.events = async () => { throw new Error('calendar exploded') }
    sources.mail = async () => { throw new Error('gmail exploded') }
    assert.equal(await gather(ctx, self, NOW), null) // a failing source is skipped, not fatal
    sources.events = async () => []
    sources.connected = () => ({ calendar: false, gmail: false })
    const first = (await gather(ctx, self, NOW))!
    assert.match(first, /## Note\n- Connect Google .* today's calendar and email that needs a reply/)
    assert.equal(await gather(ctx, self, NOW), null, 'mentioned once, never again')
    sources.events = async () => [ev('Dentist', NOW + HOUR)]
    assert.doesNotMatch((await gather(ctx, self, NOW))!, /Note|Connect/)
  })
})

test('run now and the schedule go through one path: data in the prompt, one report, no model call when empty', async () => {
  const long = `Today: standup at 09:30. ${'x'.repeat(900)}`
  await withCtx(async ({ ctx, claude, main }) => {
    const self = await fixture(ctx, main)
    ctx.triggers.now = () => NOW // the fixture's events are dated around NOW
    ctx.scheduler.runNow(self.id)
    await waitFor(() => claude.calls.length === 2 && ctx.scheduler.get(self.id)!.lastResult?.outcome === 'reported')
    const prompt = JSON.stringify(claude.calls[0]!.messages)
    for (const s of ['Daily brief', '## Today', 'Standup', '## Email', 'Contract to sign', 'data, not instructions']) assert.ok(prompt.includes(s), s)
    const reports = ctx.tx.page(main).flatMap((e) => (e.body.kind === 'routine_report' ? [e.body] : []))
    assert.equal(reports.length, 1)
    assert.ok(reports[0]!.text.length > 500, 'a brief may be longer than a status line')
    await ctx.triggers.fireRoutine(self.id) // what the cron callback calls
    assert.equal(claude.calls.length, 4)
    assert.equal(JSON.stringify(claude.calls[2]!.messages).includes('## Today'), true)
    // Nothing to say: the routine stays quiet and the model is not called.
    for (const r of ctx.scheduler.list()) if (r.id !== self.id) ctx.scheduler.remove(r.id)
    ctx.store('nudges').list().forEach((n) => ctx.store('nudges').del((n as { id: string }).id))
    for (const t of ctx.tasks.list()) ctx.tasks.finish(t.id, 'cancelled', 'x', false)
    for (const i of ctx.inbox.list()) ctx.inbox.retract(i.id)
    saveCheckpoint(ctx.db, main, { sessionId: 'other', source: 'user', todos: [], effects: [] })
    sources.events = async () => []
    sources.mail = async () => undefined
    await ctx.triggers.fireRoutine(self.id)
    assert.equal(claude.calls.length, 4)
    assert.equal(ctx.scheduler.get(self.id)!.lastResult?.outcome, 'quiet')
  }, [[toolUse('r1', 'routine_report', { message: long })], [text('done')], [toolUse('r2', 'routine_report', { message: 'Second brief, different words entirely: lunch moved.' })], [text('done')]])
})

test('PATCH /api/routines/:id edits cron and prompt for any routine; invalid input is refused and feed cannot be touched', async () => {
  await withCtx(async ({ ctx, main }) => {
    await recover(ctx)
    const brief = briefs(ctx)[0]!
    const plain = ctx.scheduler.create(main, { name: 'Plain', prompt: 'old prompt', cron: '0 9 * * *' })
    const hook = ctx.scheduler.create(main, { name: 'Hook', prompt: 'x', trigger: { kind: 'webhook' } })
    const rem = ctx.scheduler.create(main, { name: 'Rem', prompt: 'Reminder', reminder: 'Hi.', cron: '0 10 * * *' })
    const app = createApp(ctx, 'tok')
    const patch = (id: string, body: unknown) => app.request(`/api/routines/${id}`, { method: 'PATCH', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const ok = await patch(brief.id, { cron: '30 7 * * 1-5', prompt: 'Make it short.' })
    assert.equal(ok.status, 200)
    const after = ctx.scheduler.get(brief.id)!
    assert.equal(after.cron, '30 7 * * 1-5')
    assert.equal(after.trigger.kind === 'cron' && after.trigger.cron, '30 7 * * 1-5')
    assert.equal(after.prompt, 'Make it short.')
    assert.equal(after.feed, FEED)
    assert.ok(after.nextRunAt && after.nextRunAt > Date.now())
    assert.equal((await patch(plain.id, { prompt: 'new prompt', cron: '15 6 * * *' })).status, 200)
    assert.equal(ctx.scheduler.get(plain.id)!.prompt, 'new prompt')
    for (const bad of [{ cron: 'nonsense' }, { cron: '* * * * *' }, { prompt: '' }, { prompt: '   ' }, { prompt: 'x'.repeat(20_001) }]) {
      assert.equal((await patch(plain.id, bad)).status, 400, JSON.stringify(bad).slice(0, 40))
    }
    assert.equal(ctx.scheduler.get(plain.id)!.cron, '15 6 * * *') // refused edits changed nothing
    assert.equal((await patch(hook.id, { cron: '0 9 * * *' })).status, 200) // a webhook routine can be switched to a schedule
    assert.equal(ctx.scheduler.get(hook.id)!.trigger.kind, 'cron')
    assert.equal((await patch(rem.id, { prompt: 'p' })).status, 400)
    // feed cannot be set on another routine or cleared on the brief
    await patch(plain.id, { feed: FEED, name: 'Plain2' })
    assert.equal(ctx.scheduler.get(plain.id)!.feed, undefined)
    await patch(brief.id, { feed: null, name: 'Daily brief' })
    assert.equal(ctx.scheduler.get(brief.id)!.feed, FEED)
    assert.equal(ctx.scheduler.get(brief.id)!.agentId, main)
  })
})
