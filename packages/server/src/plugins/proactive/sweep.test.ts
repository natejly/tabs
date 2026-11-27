import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mock } from 'node:test'
import { proactivityOf } from '../../agents.js'
import { log } from '../../log.js'
import { accounts, net, sealRefresh } from '../google/client.js'
import { pickAll, pickReadable } from '../google/accounts.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import proactive from './index.js'
import type { Signal } from './rules.js'
import type { Nudge } from './state.js'
import { DEFAULTS, dropConflicts, getConfig, nudges, recordOwnerMessage, rowOf, runSweep, setConfig, sources, sweepDue } from './sweep.js'

const HOUR = 3_600_000
const real_sources = { ...sources } // run() swaps the collectors for fakes
const NOW = Date.now()
const mail = (id: string, o: Partial<Signal> = {}): Signal =>
  ({ source: 'gmail', key: `gmail:a:${id}`, title: `Subject ${id}`, text: 'Could you send the report?', from: 'Sam', at: NOW - HOUR, threadId: id, account: 'me@x.co', link: `https://mail.google.com/#inbox/${id}`, ...o })

const run = async (fn: (c: { ctx: Ctx; set(s: Signal[]): void; cal(s: Signal[]): void; main: string }) => Promise<void>, script: ConstructorParameters<typeof FakeClaude>[0] = []) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude(script))
  ctx.settings.put({ timezone: 'UTC' }, 'owner')
  const real = { ...sources }
  let signals: Signal[] = [], cals: Signal[] = []
  sources.gmail = async () => signals
  sources.calendar = async () => cals
  sources.gtasks = async () => []
  sources.readable = () => true // these tests fake the collectors, so an account is assumed
  const main = ctx.agents.ensureMain()
  ctx.agents.update(main.id, { proactivity: { ...proactivityOf(ctx.agents.get(main.id)!), activeHours: null } })
  try { await fn({ ctx, set: (s) => { signals = s }, cal: (s) => { cals = s }, main: main.id }) } finally { Object.assign(sources, real); cleanup() }
}
const rows = (ctx: Ctx) => ctx.inbox.list().filter((i) => i.pluginId === 'proactive')

test('a sweep posts one row per item with actions; an identical second sweep posts nothing', async () => {
  await run(async ({ ctx, set, main }) => {
    set([mail('t1')])
    assert.equal(await runSweep(ctx, NOW), 1)
    const [r] = rows(ctx)
    assert.equal(r!.id, 'nudge:gmail:a:t1')
    assert.equal(r!.agentId, main)
    assert.equal(r!.actionable, true)
    assert.deepEqual(r!.actions!.map((a) => a.id), ['remind', 'draft', 'open', 'done', 'dismiss', 'mute'])
    assert.equal(r!.actions!.find((a) => a.id === 'open')!.url, 'https://mail.google.com/#inbox/t1')
    const events: unknown[] = []
    ctx.hub.subscribe((ch) => ch === 'inbox' && events.push(1))
    assert.equal(await runSweep(ctx, NOW + HOUR), 0)
    assert.equal(events.length, 0)
    assert.equal(rows(ctx).length, 1)
  })
})

test('a new message in the thread re-surfaces it as unread; a quiet source posts nothing at all', async () => {
  await run(async ({ ctx, set }) => {
    assert.equal(await runSweep(ctx, NOW), 0)
    assert.equal(rows(ctx).length, 0)
    set([mail('t1')])
    await runSweep(ctx, NOW)
    set([mail('t1', { at: NOW + 1000 })])
    assert.equal(await runSweep(ctx, NOW + HOUR), 1)
  })
})

test('at most 5 rows per sweep; the rest wait for the next one', async () => {
  await run(async ({ ctx, set }) => {
    set(Array.from({ length: 8 }, (_, i) => mail(`t${i}`, { at: NOW - i * 1000 })))
    assert.equal(await runSweep(ctx, NOW), 5)
    assert.equal(await runSweep(ctx, NOW + HOUR), 3)
    assert.equal(rows(ctx).length, 8)
  })
})

test('disabled config posts nothing; a failing source is skipped', async () => {
  await run(async ({ ctx, set }) => {
    set([mail('t1')])
    setConfig(ctx, { ...DEFAULTS, enabled: false })
    assert.equal(await runSweep(ctx, NOW), 0)
    assert.equal(sweepDue(ctx, NOW), false)
    setConfig(ctx, DEFAULTS)
    sources.calendar = async () => { throw new Error('not connected') }
    assert.equal(await runSweep(ctx, NOW), 1)
  })
})

test('Done, Dismiss and Mute retract and set state; muted never returns, dismissed returns on change', async () => {
  await run(async ({ ctx, set }) => {
    set([mail('a'), mail('b'), mail('c')])
    await runSweep(ctx, NOW)
    const act = async (id: string, a: string) => { const it = ctx.inbox.get(`nudge:gmail:a:${id}`)!; await proactive.inbox!.act!(ctx, it, it.actions!.find((x) => x.id === a)!) }
    await act('a', 'done'); await act('b', 'dismiss'); await act('c', 'mute')
    assert.equal(rows(ctx).length, 0)
    assert.deepEqual(['a', 'b', 'c'].map((i) => nudges(ctx).get(`nudge:gmail:a:${i}`)!.status), ['handled', 'dismissed', 'muted'])
    assert.equal(await runSweep(ctx, NOW + HOUR), 0)
    set([mail('a', { at: NOW + 5 }), mail('b', { at: NOW + 5 }), mail('c', { at: NOW + 5 })])
    assert.equal(await runSweep(ctx, NOW + 2 * HOUR), 2)
    assert.equal(ctx.inbox.get('nudge:gmail:a:c'), undefined)
  })
})

test('Remind me creates a once routine ahead of the deadline; Draft reply asks the Bot to draft, not send', async () => {
  await run(async ({ ctx, set, main }) => {
    const deadline = NOW + 10 * HOUR
    set([mail('t1', { text: `Please confirm. Respond by ${new Date(deadline).toISOString().slice(0, 10)}` }), mail('t2')])
    await runSweep(ctx, NOW)
    const it = ctx.inbox.get('nudge:gmail:a:t2')!
    await proactive.inbox!.act!(ctx, it, it.actions!.find((a) => a.id === 'remind')!)
    const [r] = ctx.scheduler.list(main)
    assert.equal(r!.trigger.kind, 'once')
    assert.equal(r!.reminderUntrusted, true)
    assert.ok(r!.trigger.kind === 'once' && r!.trigger.at > Date.now() + 2 * HOUR)
    const d = ctx.inbox.get('nudge:gmail:a:t1')!
    const card = ctx.tx.add(main, ctx.agents.get(main)!.currentSessionId, { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: { title: 'Go?', label: 'Yes' }, fallback: 'f', state: 'active' })
    await proactive.inbox!.act!(ctx, d, d.actions!.find((a) => a.id === 'draft')!)
    assert.equal((ctx.tx.get(card.entryId)!.body as { state: string }).state, 'active') // a button is not a typed reply: queue:true keeps it from closing cards
    const prompts = ctx.tx.page(main).flatMap((e) => (e.body.kind === 'user_message' ? [e.body.text] : []))
    await ctx.loop.idle(main)
    assert.match(prompts.join('\n'), /Gmail draft.*do not send/s)
    assert.equal(ctx.inbox.get(d.id), undefined)
  }, [[text('Drafted.')]])
})

test('reconcile returns the open nudges only', async () => {
  await run(async ({ ctx, set }) => {
    set([mail('a'), mail('b')])
    await runSweep(ctx, NOW)
    const it = ctx.inbox.get('nudge:gmail:a:a')!
    await proactive.inbox!.act!(ctx, it, it.actions!.find((x) => x.id === 'done')!)
    assert.deepEqual(proactive.inbox!.reconcile!(ctx).map((r) => r.id), ['nudge:gmail:a:b'])
  })
})

test('past-deadline rows are closed by the next sweep', async () => {
  await run(async ({ ctx, set }) => {
    const d = new Date(NOW + 2 * HOUR).toISOString().slice(0, 10)
    set([mail('t1', { text: `Deadline ${d}` })])
    await runSweep(ctx, NOW)
    assert.equal(rows(ctx).length, 1)
    set([])
    await runSweep(ctx, NOW + 3 * 24 * HOUR)
    assert.equal(rows(ctx).length, 0)
  })
})

test('sweepDue honors the interval, and one idle check-in follows a quiet stretch', async () => {
  await run(async ({ ctx }) => {
    assert.equal(sweepDue(ctx, NOW), true)
    await runSweep(ctx, NOW)
    assert.equal(sweepDue(ctx, NOW + 2 * HOUR), false)
    assert.equal(sweepDue(ctx, NOW + 3 * HOUR), true)
    setConfig(ctx, { ...getConfig(ctx), everyHours: 12 })
    recordOwnerMessage(ctx, NOW + HOUR)
    assert.equal(sweepDue(ctx, NOW + 5 * HOUR), false)
    assert.equal(sweepDue(ctx, NOW + 8 * HOUR), true)
    await runSweep(ctx, NOW + 8 * HOUR)
    assert.equal(sweepDue(ctx, NOW + 9 * HOUR), false)
  })
})

test('migrate drops the retired repeat-offer log and dismisses only its open routine cards', async () => {
  await run(async ({ ctx, main }) => {
    const agent = ctx.agents.get(main)!
    const t = { agent, tAgentId: main, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    const turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    const mk = (name: string, cron: string, reason: string) => ctx.suggestions.create(t, turn, { kind: 'routine', name, prompt: name, cron }, reason)
    const offer = mk('summarize my unread newsletters', '0 9 * * *', 'You asked this on 3 different days. Run it every morning? x')
    const other = mk('check the build', '0 9 * * *', 'A background task finished') // same name and cron as a pattern record, but not this feature's reason
    kvSet(ctx.db, 'proactive:msgs', '{}')
    nudges(ctx).put({ id: 'pattern:abc', agentId: main, kind: 'pattern' as never, source: 'app' as never, title: 'summarize my unread newsletters', why: 'Repeated ask', next: '', at: NOW, fp: '', status: 'handled', near: false, firstSeenAt: NOW, surfacedAt: NOW, updatedAt: NOW })
    nudges(ctx).put({ id: 'pattern:def', agentId: main, kind: 'pattern' as never, source: 'app' as never, title: 'check the build', why: 'Repeated ask', next: '', at: NOW, fp: '', status: 'handled', near: false, firstSeenAt: NOW, surfacedAt: NOW, updatedAt: NOW })
    await proactive.migrate!(ctx)
    await proactive.migrate!(ctx) // idempotent
    assert.equal(ctx.suggestions.get(offer.id)!.status, 'dismissed')
    assert.equal(ctx.suggestions.get(other.id)!.status, 'open')
    assert.equal(kvGet(ctx.db, 'proactive:msgs'), undefined)
    assert.equal(nudges(ctx).list().filter((n) => n.id.startsWith('pattern:')).length, 0)
  })
})

test('a source that keeps failing the same way logs once across sweeps; a success re-arms it', async () => {
  await run(async ({ ctx }) => {
    const err = mock.method(log, 'error', () => {})
    let fail = true
    sources.calendar = async () => { if (fail) throw new Error('Google account a@x.co allows Off for Calendar'); return [] }
    try {
      await runSweep(ctx, NOW)
      await runSweep(ctx, NOW + HOUR)
      assert.equal(err.mock.callCount(), 1)
      fail = false
      await runSweep(ctx, NOW + 2 * HOUR)
      fail = true
      await runSweep(ctx, NOW + 3 * HOUR)
      assert.equal(err.mock.callCount(), 2)
    } finally { err.mock.restore() }
  })
})

test('collectors skip accounts that need signing in again', async () => {
  await run(async ({ ctx, main }) => {
    const mk = (id: string, o = {}) => ({ id, email: `${id}@x.co`, color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, ...o })
    accounts(ctx).put(mk('ok'))
    accounts(ctx).put(mk('bad', { invalid: true }))
    assert.deepEqual(pickAll(ctx, main).map((a) => a.id), ['ok'])
  })
})

test('background collectors skip accounts whose level for the service is Off', async () => {
  await run(async ({ ctx, main }) => {
    const mk = (id: string, o = {}) => ({ id, email: `${id}@x.co`, color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, ...o })
    accounts(ctx).put(mk('school', { perms: { gmail: 'read', calendar: 'off', drive: 'off' } }))
    accounts(ctx).put(mk('home', { perms: { gmail: 'read', calendar: 'read', drive: 'read' } }))
    assert.deepEqual(pickReadable(ctx, main, 'calendar').map((a) => a.id), ['home'])
    assert.deepEqual(pickReadable(ctx, main, 'gmail').map((a) => a.id), ['home', 'school'])
  })
})

test('calendar and tasks sweeps make no Google call for an account whose Calendar is Off, and still call for one that is On', async () => {
  await run(async ({ ctx, main }) => {
    const mk = (id: string, calendar: 'off' | 'read') => ({ id, email: `${id}@x.co`, color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, perms: { gmail: 'read' as const, calendar, drive: 'off' as const } })
    const real = net.fetch
    const urls: string[] = []
    net.fetch = async (u) => { urls.push(String(u)); throw new Error('stop') } // any call proves the account was not skipped
    try {
      accounts(ctx).put(mk('school', 'off'))
      await real_sources.calendar(ctx, main, NOW)
      await real_sources.gtasks(ctx, main, NOW)
      assert.deepEqual(urls, [])
      accounts(ctx).put(mk('home', 'read'))
      // no OAuth client in the test ctx, so the On account fails past the permission check: proof it was not skipped
      await assert.rejects(real_sources.calendar(ctx, main, NOW), (e: Error) => !/allows Off/.test(e.message))
    } finally { net.fetch = real }
  })
})

// ---- removed calendar-overlap check: leftover cards are dropped at startup ----

const rec = (o: Partial<Nudge>): Nudge => ({ id: 'x', agentId: 'm', kind: 'conflict' as Nudge['kind'], source: 'calendar', title: 't', why: 'w', next: 'n', at: NOW, deadline: NOW + HOUR, fp: '1|2', status: 'open', near: false, firstSeenAt: NOW, surfacedAt: NOW, updatedAt: NOW, ...o })

test('dropConflicts deletes stored conflict cards and retracts the open ones, leaving other kinds', async () => {
  await run(async ({ ctx, main }) => {
    const open = rec({ id: 'nudge:conflict:a|b', agentId: main })
    const dismissed = rec({ id: 'nudge:conflict:c|d', agentId: main, status: 'dismissed' })
    const keep = rec({ id: 'nudge:deadline:x', agentId: main, kind: 'deadline' })
    for (const r of [open, dismissed, keep]) { nudges(ctx).put(r); ctx.inbox.publish(rowOf(ctx, r)) }
    dropConflicts(ctx)
    assert.equal(nudges(ctx).get(open.id), undefined)
    assert.equal(nudges(ctx).get(dismissed.id), undefined)
    assert.equal(ctx.inbox.get(open.id), undefined)
    assert.ok(nudges(ctx).get(keep.id))
    assert.ok(ctx.inbox.get(keep.id))
  })
})

test('nothing connected: the sweep neither becomes due nor reads, and stamps nothing', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    let reads = 0
    const real = { ...sources }
    sources.gmail = async () => (reads++, [])
    sources.calendar = async () => (reads++, [])
    ctx.settings.put({ timezone: 'UTC' }, 'owner')
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { proactivity: { ...proactivityOf(ctx.agents.get(main.id)!), activeHours: null } })
    assert.equal(sweepDue(ctx, NOW), false)
    assert.equal(await runSweep(ctx, NOW), 0)
    assert.equal(reads, 0)
    assert.equal(kvGet(ctx.db, 'proactive:lastSweep'), undefined)
    Object.assign(sources, real)
  } finally { cleanup() }
})
