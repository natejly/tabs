import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proactivityOf } from '../../agents.js'
import { scheduleCheckin } from '../../feel.js'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { promiseOf } from './decide.js'
import proactive, { onRoutine, sweep, type Watch } from './index.js'
import { askOf, gist, restates } from './promises.js'

type C = ReturnType<typeof makeCtx>['ctx']
const watches = (ctx: C) => ctx.store<Watch>('watches')
/** The product default, "Act on its own": the suite's own default asks for a routine. */
const acts = (ctx: C) => ctx.settings.put({ autonomy: 'high', autonomyOverride: false }, 'owner')

test('a long job registers a watch and the watch deletes itself when the job finishes', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const stop = proactive.start!(ctx)
  try {
    const main = ctx.agents.ensureMain()
    const { task } = ctx.tasks.start(main.id, 'shell', 'sleep 30', undefined, { watchPid: false })
    const w = watches(ctx).get(`job:${task.id}`)
    assert.equal(w?.end, 'finishes, fails, or the log stalls')
    assert.equal(w?.intervalMs, 10 * 60_000)
    assert.equal(w?.kind, 'job')
    const inbox = ctx.inbox.list().length
    sweep(ctx, Date.now() + w!.intervalMs + 1)
    sweep(ctx, Date.now() + w!.intervalMs * 3)
    assert.equal(ctx.inbox.list().length, inbox)
    ctx.tasks.finish(task.id, 'done', 'ok', false)
    assert.equal(watches(ctx).get(`job:${task.id}`), undefined)
    const check = scheduleCheckin(ctx, main.id, 'other', 'compile')
    assert.equal(watches(ctx).get(`routine:${check}`), undefined)
  } finally { stop(); cleanup() }
})

test('a routine watch pauses when the routine pauses and deletes when it is done', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const r = ctx.scheduler.create(main.id, { name: 'Watch: deploy', prompt: 'check', trigger: { kind: 'cron', cron: '0 * * * *' }, until: true })
    onRoutine(ctx, r)
    const w = watches(ctx).get(`routine:${r.id}`)
    assert.equal(w?.kind, 'wait')
    assert.match(w?.end ?? '', /reports done/)
    ctx.scheduler.update(r.id, { paused: true })
    onRoutine(ctx, ctx.scheduler.get(r.id)!)
    assert.equal(watches(ctx).get(`routine:${r.id}`)?.status, 'paused')
    const cur = ctx.scheduler.get(r.id)!
    ctx.scheduler.put({ ...cur, state: 'done', paused: true })
    onRoutine(ctx, ctx.scheduler.get(r.id)!)
    assert.equal(watches(ctx).get(`routine:${r.id}`), undefined)
  } finally { cleanup() }
})

test('remind me creates one routine; a fuzzy remind creates one too (act, then tell); a promise becomes one follow-up', async () => {
  const claude = new FakeClaude([[text('Noted.')], [text('Ok.')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    acts(ctx)
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'remind me to call the bank at 3pm' })
    await ctx.loop.idle(main.id)
    const made = ctx.scheduler.list(main.id)
    assert.equal(made.length, 1)
    assert.equal(made[0]!.trigger.kind, 'once')
    assert.match(made[0]!.reminder ?? '', /call the bank/)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'maybe remind me at 9am to stretch' })
    await ctx.loop.idle(main.id)
    assert.equal(ctx.scheduler.list(main.id).length, 1) // A10: a fuzzy remind is an offer; nothing is created behind the owner's back
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: "I'll check back when the PR lands", messageId: 'm3', messageText: 'ship the PR' })
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: "I'll check back when the PR lands", messageId: 'm4', messageText: 'ship the PR' })
    const follow = ctx.scheduler.list(main.id).filter((r) => r.name.startsWith('Follow up:'))
    assert.equal(follow.length, 1)
    assert.equal(follow[0]!.trigger.kind, 'once')
    assert.equal(watches(ctx).get(`routine:${follow[0]!.id}`)?.kind, 'wait')
  } finally { cleanup() }
})

test('a finished repeated ask offers one routine and waits; filler is not reported', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const agent = ctx.agents.get(main.id)!
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm1', messageText: 'run the changelog regularly' })
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm2', messageText: 'fix the login bug' })
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm3', messageText: 'write a file again' }) // a redo is not a schedule
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm4', messageText: 'do the same next time' })
    const open = ctx.suggestions.list(main.id, 'open')
    assert.equal(open.length, 1)
    assert.equal(open[0]!.kind, 'routine')
    assert.equal(ctx.scheduler.list(main.id).some((r) => r.name.includes('changelog')), false)
    const r = ctx.scheduler.create(main.id, { name: 'Hourly', prompt: 'look', trigger: { kind: 'cron', cron: '0 * * * *' } })
    const c = { ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, routine: { id: r.id, runId: 'run1' } } as ToolCtx
    const quiet = await ctx.triggers.report(c, { message: 'Still working.', notify: false, done: false })
    assert.match(quiet, /not sent/)
    assert.equal(ctx.tx.page(agent.id).filter((e) => e.body.kind === 'routine_report').length, 0)
    await ctx.triggers.report(c, { message: 'The build failed.', notify: false, done: false })
    assert.equal(ctx.tx.page(agent.id).filter((e) => e.body.kind === 'routine_report').length, 1)
  } finally { cleanup() }
})

test('statements and time-less reminders create no routine; a dated reminder creates a one-shot (A10/A11)', async () => {
  const msgs = ['remind me to call mom', 'remind me in 10 minutes', 'maybe check my inbox every day sometimes', 'We deploy daily and the build keeps breaking', 'tell me when you are done']
  const { ctx, cleanup } = makeCtx(new FakeClaude(Array.from({ length: 8 }, () => [text('ok')])))
  try {
    const main = ctx.agents.ensureMain()
    for (const [i, m] of msgs.entries()) {
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: `n${i}`, text: m, initiator: 'user' })
      await ctx.loop.idle(main.id)
    }
    assert.equal(ctx.scheduler.list(main.id).length, 0)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'y', text: 'remind me tomorrow at 9am to stretch', initiator: 'user' })
    await ctx.loop.idle(main.id)
    const made = ctx.scheduler.list(main.id)
    assert.equal(made.length, 1)
    assert.equal(made[0]!.trigger.kind, 'once')
    const h = new Date((made[0]!.trigger as { at: number }).at).toLocaleTimeString('en-GB', { timeZone: ctx.settings.timezone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    assert.equal(h, '09:00')
  } finally { cleanup() }
})

// A8: a promise in a tainted turn must not become an unattended once-routine, and `what` is restricted to a safe charset.
test('a promise in a tainted turn creates no routine; the same reply untainted still does, with a sanitized what', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    acts(ctx)
    const main = ctx.agents.ensureMain()
    const reply = "I'll update you once the `deploy` $(evil) lands"
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: reply, messageId: 'm1', messageText: 'read my email', sources: ['gmail'] })
    assert.equal(ctx.scheduler.list(main.id).length, 0)
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: reply, messageId: 'm2', messageText: 'read my email' })
    const made = ctx.scheduler.list(main.id)
    assert.equal(made.length, 1)
    assert.doesNotMatch(made[0]!.name, /[`$()]/)
  } finally { cleanup() }
})

test('a dated promise is scheduled for that day, once, and not when the Bot already scheduled it', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    acts(ctx)
    const main = ctx.agents.ensureMain()
    const say = (text: string, tools?: string[]) => proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text, messageId: 'm1', messageText: 'any news on the visa?', ...(tools ? { tools } : {}) })
    say("I'll check back tomorrow at 3pm.", ['routine_create'])
    assert.equal(ctx.scheduler.list(main.id).length, 0)
    say("I'll check back tomorrow at 3pm.")
    say("Yep, I'll remind you tomorrow at 3pm.") // restating it
    say("I'll check back in 5 days.") // a second promise is its own follow-up
    const made = ctx.scheduler.list(main.id)
    assert.equal(made.length, 2)
    const first = made.map((r) => (r.trigger.kind === 'once' ? r.trigger.at : 0)).sort((a, b) => a - b)[0]!
    assert.ok(first - Date.now() > 9 * 3_600_000)
    assert.match(made.map((r) => r.prompt).join('\n'), /check back tomorrow at 3pm/)
  } finally { cleanup() }
})

const PROMISE = "I'll check back tomorrow at 9am and read the harbor page out."
const say = (ctx: C, id: string, text: string) => proactive.turnDone!(ctx, { agentId: id, source: 'user', text, messageId: 'm1', messageText: 'any news on the harbor?' })
const cards = (ctx: C, id: string) => ctx.suggestions.list(id, 'open')

test('a promise is scheduled at once only where the Bot may create routines without asking', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const bot = (o: Parameters<typeof ctx.agents.create>[0]) => ctx.agents.create(o).id
    const tomorrow9 = new Intl.DateTimeFormat('en-GB', { timeZone: ctx.settings.timezone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    for (const [level, direct] of [['high', true], ['balanced', false], ['careful', false], [undefined, false]] as const) { // undefined: the general level, Ask first
      const id = bot({ name: `At ${level}` })
      if (level) ctx.agents.update(id, { autonomy: level })
      say(ctx, id, PROMISE)
      assert.deepEqual([ctx.scheduler.list(id).length, cards(ctx, id).length], direct ? [1, 0] : [0, 1], `${level}`)
      if (direct) continue
      const p = cards(ctx, id)[0]!.payload
      assert.ok(p.kind === 'routine' && p.at! > Date.now())
      assert.equal(tomorrow9.format(p.at), '09:00')
      assert.match(p.prompt, /You told the owner: "I'll check back tomorrow at 9am/)
      assert.match(cards(ctx, id)[0]!.title, /\(once, .*9:00\sAM\)$/)
      assert.match(ctx.suggestions.pendingNotices(id).join(), /Not scheduled yet: /) // so it does not go on saying it is
    }
    // one surface held on a Bot that otherwise acts
    const held = bot({ name: 'Held', approvalModes: { automation_write: 'needs-approval' } })
    ctx.agents.update(held, { autonomy: 'high' })
    say(ctx, held, PROMISE)
    assert.deepEqual([ctx.scheduler.list(held).length, cards(ctx, held).length], [0, 1])
  } finally { cleanup() }
})

test('Ask first: one card per promise, and nothing is scheduled until the owner accepts it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id
    say(ctx, id, PROMISE)
    say(ctx, id, "Yes, I'll remind you tomorrow at 9am.") // the same time again
    assert.equal(cards(ctx, id).length, 1)
    const card = cards(ctx, id)[0]!
    ctx.suggestions.dismiss(card.id)
    say(ctx, id, PROMISE)
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 0], 'a no is not asked again')

    const other = ctx.agents.create({ name: 'Asks too' }).id
    say(ctx, other, PROMISE)
    const s = cards(ctx, other)[0]!, at = (s.payload as { at: number }).at
    await ctx.suggestions.accept(s.id)
    await waitFor(() => ctx.tx.page(other).some((e) => e.body.kind === 'approval' && e.body.status === 'pending')) // the same card routine_create raises
    assert.equal(ctx.scheduler.list(other).length, 0)
    const ask = ctx.tx.page(other).flatMap((e) => (e.body.kind === 'approval' ? [e.body] : []))[0]!
    assert.equal(ctx.approvals.resolve(ask.approvalId, 'allow-once'), true)
    await waitFor(() => ctx.scheduler.list(other).length === 1)
    assert.deepEqual(ctx.scheduler.list(other)[0]!.trigger, { kind: 'once', at })
    say(ctx, other, PROMISE)
    assert.deepEqual([cards(ctx, other).length, ctx.scheduler.list(other).length], [0, 1], 'already scheduled')
  } finally { cleanup() }
})

test('a card for one set time: refused once the time has passed, and then it does not use up the open limit', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const now = Date.now
  try {
    const agent = ctx.agents.create({ name: 'Late' })
    const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    const mk = (name: string, at: number) => ctx.suggestions.create(t, turn, { kind: 'routine', name, prompt: `do ${name}`, cron: '', at }, 'why')
    assert.throws(() => mk('Past', Date.now() - 1), /must be in the future/)
    const a = mk('One', Date.now() + 60_000)
    mk('Two', Date.now() + 60_000)
    assert.throws(() => mk('Three', Date.now() + 60_000), /open suggestions/)
    Date.now = () => now() + 120_000
    await assert.rejects(ctx.suggestions.accept(a.id), /That time has passed/)
    assert.equal(ctx.suggestions.get(a.id)!.status, 'open')
    assert.equal(ctx.scheduler.list(agent.id).length, 0)
    mk('Three', Date.now() + 60_000)
  } finally { Date.now = now; cleanup() }
})

test('Ask first: a card the owner ignored does not stop a later follow-up of the same name once its time has passed', async () => {
  const now = Date.now
  // The three names that repeat: a named time, no time at all, "once X lands"; with how long until the Bot says it again.
  for (const [reply, later] of [["I'll check back in 2 hours.", 26], ["I'll check back.", 24], ["I'll tell you once the build lands.", 24 * 7]] as const) {
    const { ctx, cleanup } = makeCtx(new FakeClaude([[text(reply)], [text(reply)], [text(reply)]]))
    try {
      ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
      const id = ctx.agents.create({ name: 'Asks' }).id
      const ask = async (messageId: string) => { await ctx.loop.sendPrompt({ agentId: id, messageId, text: 'any news on the harbor?' }); await ctx.loop.idle(id) }
      await ask('m1')
      const first = cards(ctx, id)[0]!
      Date.now = () => now() + 10 * 60_000
      await ask('m2')
      assert.deepEqual(cards(ctx, id).map((s) => s.id), [first.id], `${reply}: its card is still good`)
      Date.now = () => now() + later * 3_600_000
      await ask('m3')
      const open = cards(ctx, id)
      assert.equal(open.length, 1, `${reply}: a new card, and the late one is out of the way`)
      assert.notEqual(open[0]!.id, first.id)
      assert.ok(open[0]!.payload.kind === 'routine' && open[0]!.payload.at! > Date.now(), reply)
      assert.equal(ctx.suggestions.get(first.id)!.status, 'dismissed')
      assert.equal(ctx.scheduler.list(id).length, 0)
      await ctx.suggestions.accept(open[0]!.id) // not "That time has passed"
    } finally { Date.now = now; cleanup() }
  }
})

test('Ask first: a promise still gets its card behind two ignored suggestions, and the Bot is told when none could be made', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const agent = ctx.agents.create({ name: 'Asks' }), id = agent.id
    const t = { agent, tAgentId: id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    const suggest = (name: string) => ctx.suggestions.create(t, turn, { kind: 'agent', name, instructions: 'x' }, 'why')
    const timed = () => cards(ctx, id).filter((s) => s.payload.kind === 'routine').map((s) => s.payload.kind === 'routine' && s.payload.name)
    suggest('One'); suggest('Two')
    say(ctx, id, "I'll remind you tomorrow at 9am to call the bank.")
    assert.deepEqual(timed(), ["Follow up: I'll remind you tomorrow at 9am to call the bank"])
    assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled yet: .*The owner has a card/)
    assert.throws(() => suggest('Three'), /already have 2 open/) // the limit for the rest is what it was

    say(ctx, id, "I'll remind you tomorrow at 10am to call the school.")
    say(ctx, id, "I'll remind you tomorrow at 11am to call the office.") // a third promise nobody has answered
    assert.equal(timed().length, 2)
    const told = ctx.suggestions.takeNotices(id)
    assert.match(told[1]!, /^Not scheduled: I'll remind you tomorrow at 11am to call the office\. No card was made/)
    assert.equal(ctx.scheduler.list(id).length, 0)

    ctx.suggestions.dismiss(cards(ctx, id).find((s) => s.payload.kind === 'routine')!.id)
    say(ctx, id, "I'll remind you tomorrow at 9am to call the bank.") // a no is not asked again, but the Bot may not go on promising it
    assert.equal(timed().length, 1)
    assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled: .*dismissed/)
  } finally { cleanup() }
})

test('restates: the same promise again, or one about something else', () => {
  const card = "Follow up: I'll check back tomorrow at 9am and read the harbor page out"
  for (const again of [card, "Follow up: Yes, I'll remind you tomorrow at 9am", "Follow up: I'll look at the harbor page again tomorrow", 'Follow up: Sure, tomorrow at 900 I will check back']) assert.equal(restates(gist(again), card), true, again)
  for (const other of ["Follow up: I'll remind you tomorrow to pay the rent", "Follow up: I'll remind you tomorrow at 9am to call Jo about the harbor", 'Follow up: the build']) assert.equal(restates(gist(other), card), false, other)
  assert.equal(restates(gist('Follow up: I\'ll remind you tomorrow to review PR 13'), 'Follow up: I\'ll remind you tomorrow to review PR 12'), false)
})

test('Ask first: a promise about something else at the same time gets its own card, whatever became of the first', async () => {
  const HARBOR = "I'll check back tomorrow on the harbor page.", RENT = "I'll remind you tomorrow to pay the rent." // both 9 AM
  const allow = async (ctx: C, id: string, s: { id: string }) => {
    const n = ctx.scheduler.list(id).length
    await ctx.suggestions.accept(s.id)
    const ask = () => ctx.tx.page(id).flatMap((e) => (e.body.kind === 'approval' && e.body.status === 'pending' ? [e.body] : []))[0]
    await waitFor(() => !!ask())
    ctx.approvals.resolve(ask()!.approvalId, 'allow-once')
    await waitFor(() => ctx.scheduler.list(id).length === n + 1)
  }
  for (const [first, level] of [['dismissed', 'careful'], ['open', 'careful'], ['scheduled', 'careful'], ['dismissed', 'balanced']] as const) {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      ctx.settings.put({ autonomy: level, autonomyOverride: false }, 'owner')
      const id = ctx.agents.create({ name: 'Asks' }).id
      say(ctx, id, HARBOR)
      if (first === 'dismissed') ctx.suggestions.dismiss(cards(ctx, id)[0]!.id)
      if (first === 'scheduled') await allow(ctx, id, cards(ctx, id)[0]!)
      ctx.suggestions.takeNotices(id)
      say(ctx, id, RENT)
      const rent = cards(ctx, id).find((s) => /pay the rent/.test(s.title))
      assert.ok(rent, `${first}, ${level}`)
      assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled yet: .*pay the rent\. The owner has a card/)
      say(ctx, id, "Yes, I'll remind you to pay the rent tomorrow at 9am.") // said again: no second card, and the Bot hears that it still waits
      assert.equal(cards(ctx, id).filter((s) => /rent/.test(s.title)).length, 1)
      assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled yet: .*already has a card.*pay the rent/)
      if (level !== 'careful') continue
      if (first === 'open') await allow(ctx, id, cards(ctx, id).find((s) => /harbor/.test(s.title))!)
      const had = ctx.scheduler.list(id).length
      await allow(ctx, id, rent) // sharing a minute with the first is no reason to refuse it
      assert.equal(ctx.scheduler.list(id).length, had + 1)
      const all = ctx.suggestions.list(id).length
      say(ctx, id, RENT); say(ctx, id, "I'll remind you tomorrow.")
      assert.deepEqual([ctx.suggestions.list(id).length, ctx.scheduler.list(id).length], [all, had + 1], 'already scheduled')
    } finally { cleanup() }
  }
})

test('Ask first: a promise that makes no card always tells the Bot why', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id, notices = () => ctx.suggestions.takeNotices(id).join('\n')
    say(ctx, id, "I'll look again tomorrow at 9am once the build lands.")
    notices()
    say(ctx, id, "Sure, I'll look again in 3 days at 3pm instead, once the build lands.") // the same name, another time
    assert.equal(cards(ctx, id).length, 1)
    assert.match(notices(), /^Not scheduled yet: the build\. The owner already has a card .*9:00\sAM/) // which time the card is for
    await ctx.suggestions.accept(cards(ctx, id)[0]!.id)
    await waitFor(() => ctx.tx.page(id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
    const ask = ctx.tx.page(id).flatMap((e) => (e.body.kind === 'approval' ? [e.body] : []))[0]!
    ctx.approvals.resolve(ask.approvalId, 'deny')
    await waitFor(() => ctx.suggestions.pendingNotices(id).some((n) => /was not created/.test(n)))
    notices()
    say(ctx, id, "I'll look again tomorrow at 9am once the build lands.")
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 0])
    assert.match(notices(), /^Not scheduled: the build\. The owner accepted a card for it, but nothing is set/)
  } finally { cleanup() }
})

test('Ask first and Auto: saying again that a reminder is set makes no card, whatever comes before the promise', async () => {
  const polite = ["You're welcome! I'll remind you tomorrow at 9am.", "Sounds good, I'll remind you tomorrow at 9am.", "Got it, I'll remind you tomorrow at 9am.", "Yes, it's set. I'll remind you tomorrow at 9:00 AM. Have a great day!", "Done, I put it on your list and I'll remind you tomorrow at 9am, as planned."]
  const named = ["Yes, it's set. I'll remind you tomorrow at 9am to call the dentist.", "Sure, I'll remind you about the dentist tomorrow at 9 a.m.", "Of course. For the dentist, I'll remind you tomorrow at 9am."]
  for (const level of ['careful', 'balanced'] as const) {
    const { ctx, cleanup } = makeCtx(new FakeClaude([...polite, ...named, ''].map(() => [text('Ok.')])))
    try {
      ctx.settings.put({ autonomy: level, autonomyOverride: false }, 'owner')
      const id = ctx.agents.create({ name: 'Asks' }).id
      await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'Remind me tomorrow at 9am to call the dentist' })
      await ctx.loop.idle(id)
      const set = ctx.scheduler.list(id)
      assert.deepEqual([set.length, set[0]!.prompt], [1, 'Reminder']) // its subject is only in the name and `reminder`
      ctx.scheduler.update(set[0]!.id, { name: 'Tomorrow' })
      for (const reply of [...polite, ...named]) {
        say(ctx, id, reply)
        assert.deepEqual([ctx.suggestions.list(id).length, ctx.scheduler.list(id).length], [0, 1], `${level}: ${reply}`)
        const told = ctx.suggestions.takeNotices(id).join()
        if (polite.includes(reply)) assert.match(told, /^Nothing new was scheduled: "Tomorrow" is already set for that time\. If you meant something else/, reply)
        else assert.equal(told, '', reply)
      }
      say(ctx, id, "Got it. I'll remind you tomorrow at 9am to pay the rent.")
      assert.equal(cards(ctx, id).length, 1) // something else still gets its card, and the Bot is not told the first is off
      assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled yet: .*pay the rent\. .*"Tomorrow" is already set for that time and stays/)
    } finally { cleanup() }
  }
})

test('Ask first: two promises that open alike are told apart, and one that names nothing says which one it was taken for', () => {
  const OPENING = "Done, I added that to your list for the coming week and I'll remind you tomorrow at 9am"
  for (const first of ['open', 'dismissed', 'scheduled'] as const) {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
      const id = ctx.agents.create({ name: 'Asks' }).id
      say(ctx, id, `${OPENING} to call the bank.`)
      const bank = cards(ctx, id)[0]!, p = bank.payload
      if (first !== 'open') ctx.suggestions.dismiss(bank.id)
      if (first === 'scheduled' && p.kind === 'routine') ctx.scheduler.create(id, { name: p.name, prompt: p.prompt, trigger: { kind: 'once', at: p.at! } })
      ctx.suggestions.takeNotices(id)
      say(ctx, id, `${OPENING}.`)
      assert.equal(ctx.suggestions.list(id).length, 1, first)
      assert.match(ctx.suggestions.takeNotices(id).join(), /call the bank.*If you meant something else, that is not scheduled/, first)
      say(ctx, id, `${OPENING} to pay the rent.`)
      assert.ok(cards(ctx, id).some((s) => /pay the rent/.test(s.title)), first)
      assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled yet: .*pay the rent\. The owner has a card/, first)
    } finally { cleanup() }
  }
})

const asked = (s: string) => { const now = Date.now(), p = promiseOf(s, now)!; return askOf(s, p.line, p.at, now, 'UTC') }
const parts = (s: string) => asked(s).parts.map((p) => p.text)
const title = (s: string) => { const a = asked(s); return a.title(a.parts) }

test('askOf: what a promise is about leaves out the words around it, and its own date does not count', () => {
  assert.deepEqual(parts("Great news! I'll check back tomorrow at 9am with Dr. Lee. Enjoy the weekend."), ["I'll check back tomorrow at 9am with Dr. Lee"])
  assert.deepEqual(parts("Sure, for the rent, I'll remind you tomorrow at 9am."), ["for the rent, I'll remind you tomorrow at 9am"])
  assert.equal(title("The harbor page is still down. I'll check back tomorrow."), "The harbor page is still down. I'll check back tomorrow") // it names nothing itself, so the card shows the line
  const again = (s: string, b: string) => asked(s).parts.every((p) => restates(p.gist, b))
  for (const s of ["I'll remind you on December 28 at 9:00 AM ET.", "I'll remind you tomorrow, 28 December, at 9 a.m."]) assert.equal(again(s, 'call the dentist'), true, s)
  assert.equal(again("I'll remind you tomorrow to pay invoice 28.", 'pay invoice 27'), false)
})

/** The real chat loop: what the owner wrote and what the Bot said, `mins` apart, from noon so that no "tomorrow" crosses midnight. */
async function chat(level: 'high' | 'careful' | 'balanced', turns: [owner: string, bot: string][], mins: number, check: (ctx: C, id: string, told: string[]) => void | Promise<void>) {
  const now = Date.now, start = now(), noon = new Date(start).setHours(12, 0, 0, 0)
  const clock = (late: number) => { Date.now = () => noon + now() - start + late * 60_000 }
  clock(0)
  const { ctx, cleanup } = makeCtx(new FakeClaude(turns.map(([, bot]) => [text(bot)])))
  try {
    ctx.settings.put({ autonomy: level, autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Bot' }).id
    let told: string[] = []
    for (const [i, [owner]] of turns.entries()) {
      ctx.suggestions.takeNotices(id) // only the last turn's count
      clock(i * mins)
      await ctx.loop.sendPrompt({ agentId: id, messageId: `m${i}`, text: owner })
      await ctx.loop.idle(id)
      told = ctx.suggestions.pendingNotices(id)
    }
    await check(ctx, id, told)
  } finally { Date.now = now; cleanup() }
}
const times = (ctx: C, id: string) => ctx.scheduler.list(id).map((r) => (r.trigger.kind === 'once' ? r.trigger.at : 0)).sort((a, b) => a - b)
const cardTimes = (ctx: C, id: string) => cards(ctx, id).map((s) => (s.payload.kind === 'routine' ? s.payload.at! : 0)).sort((a, b) => a - b)
const DEPLOY: [string, string][] = [['how is the deploy?', "It is running now. I'll check back in 1 hour on the deploy."], ['it broke, look at the log', "A bad config stopped it, so I fixed that and started it again. I'll check back in 1 hour on the deploy."]]
const MOVED: [string, string][] = [['the rent is due soon', "Tomorrow at 9am I'll remind you to pay the rent."], ['the day after is better', "Sure. In 2 days I'll remind you to pay the rent."]]

test('the same promise for another time is a new follow-up: scheduled where the Bot acts on its own, a card where it asks', async () => {
  for (const [turns, mins] of [[DEPLOY, 40], [MOVED, 1]] as const) {
    await chat('high', turns, mins, (ctx, id) => {
      const [a, b] = times(ctx, id)
      assert.equal(ctx.scheduler.list(id).length, 2, turns[1]![1])
      assert.ok(b! - a! > 30 * 60_000)
    })
    for (const level of ['careful', 'balanced'] as const) await chat(level, turns, mins, (ctx, id, told) => {
      const [a, b] = cardTimes(ctx, id)
      assert.equal(cards(ctx, id).length, 2, turns[1]![1])
      assert.ok(b! - a! > 30 * 60_000)
      assert.match(told.join(), /^Not scheduled yet: .*The owner has a card/)
    })
  }
  // the first one already set: the Bot hears that it stays
  await chat('careful', [['remind me tomorrow at 9am to pay the rent', 'Done.'], MOVED[1]!], 1, (ctx, id, told) => {
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [1, 1])
    assert.match(cards(ctx, id)[0]!.title, /In 2 days I'll remind you to pay the rent/)
    assert.match(told.join(), /"Reminder: to pay the rent" is already set \(once, .*9:00\sAM\) and stays\.$/)
  })
})

test('Ask first: the very same words an hour later can be accepted beside the first; for the same minute they cannot', async () => {
  const again = DEPLOY[0]!
  await chat('careful', [again, again], 40, async (ctx, id) => {
    const [first, second] = cards(ctx, id)
    assert.ok(first && second)
    const p = first.payload
    assert.ok(p.kind === 'routine')
    ctx.scheduler.create(id, { name: p.name, prompt: p.prompt, trigger: { kind: 'once', at: p.at! } })
    await assert.rejects(ctx.suggestions.accept(first.id), /already have a routine/)
    assert.equal((await ctx.suggestions.accept(second.id)).status, 'accepted')
  })
})

test('Ask first: a promise that names something else gets its card, however it is written', async () => {
  const SET = 'call the dentist'
  for (const [set, reply, shown] of [
    [SET, "Sure. I'll remind you tomorrow at 9am to call U.S. Bank.", /call U\.S\. Bank/],
    [SET, "Sure. I'll remind you tomorrow at 9am to call J. Smith about the lease.", /J\. Smith about the lease/],
    ['call K. Smith', "Sure. I'll remind you tomorrow at 9am to call J. Smith.", /J\. Smith/],
    [SET, "I'll remind you tomorrow at 9 a.m. ET to pay the rent.", /pay the rent/],
    [SET, "Sure! I'll remind you tomorrow at 9am to call the dentist. I'll also remind you to pay the rent.", /^New routine: Follow up: I'll also remind you to pay the rent \(/],
    ['pay the rent', "I'll remind you tomorrow at 9am to call the bank, and I'll follow up on the rent.", /^New routine: Follow up: I'll remind you tomorrow at 9am to call the bank \(/],
    ['pay the March 3 invoice', "Right. I'll remind you tomorrow at 9am to pay the March 5 invoice.", /March 5 invoice/],
    ['prepare the 5pm call', "I'll remind you tomorrow at 9am to prepare the 6pm call.", /6pm call/],
    ['send plan A', "I'll remind you tomorrow at 9am to send plan B.", /plan B/],
    ['call Ann', "I'll remind you tomorrow at 9am to text Ann.", /text Ann/],
  ] as const) await chat('careful', [[`remind me tomorrow at 9am to ${set}`, 'Done.'], ['and the other one, same time', reply]], 1, (ctx, id, told) => {
    assert.equal(cards(ctx, id).length, 1, reply)
    assert.match(cards(ctx, id)[0]!.title, shown)
    assert.match(told.join(), /^Not scheduled yet: .*The owner has a card.*is already set for that time and stays\.$/, reply)
    const p = cards(ctx, id)[0]!.payload
    assert.ok(p.kind === 'routine' && !p.prompt.includes(set), 'the prompt does not repeat what is already set')
  })
})

test('Ask first: a match that leaves words out is never silent', async () => {
  const set = "I'll remind you tomorrow at 9am to call the dentist."
  for (const [reply, silent] of [
    [`${set} And to pay the rent.`, false], [`${set}\nI'll also remind you to pay the rent.`, false], [`The rent is due too. ${set}`, false], ["I'll check back tomorrow at 9am on the dentist.", false],
    [`Done, it's on your list. ${set} Have a great day!`, true], ["On it. I'll remind you tomorrow at 9 a.m. to call the dentist.", true],
  ] as const) await chat('careful', [['remind me tomorrow at 9am to call the dentist', 'Done.'], ['thanks!', reply]], 1, (ctx, id, told) => {
    assert.deepEqual([ctx.suggestions.list(id).length, ctx.scheduler.list(id).length], [0, 1], reply)
    if (silent) assert.deepEqual(told, [], reply)
    else assert.match(told.join(), /^Nothing new was scheduled: "Reminder: to call the dentist" is already set for that time\. If you meant something else, that is not scheduled\.$/, reply)
  })
})

test('Ask first: a card names every promise in the line, and two untimed ones about different things are two cards', async () => {
  await chat('careful', [['anything open?', "I'll follow up on the rent. I'll remind you tomorrow at 9am to call the bank."]], 1, (ctx, id) => {
    assert.match(cards(ctx, id)[0]!.title, /follow up on the rent\. .*call the bank/)
  })
  const LONG = "I'll remind you tomorrow at 9am to send the quarterly report with all of its attachments to the finance team in"
  await chat('careful', [['the report?', `${LONG} Boston.`], ['and the other office', `${LONG} Denver.`]], 1, (ctx, id) => {
    assert.deepEqual(cards(ctx, id).map((s) => /Boston|Denver/.exec(s.title)?.[0]).sort(), ['Boston', 'Denver']) // cut in the middle, not at the end
    for (const s of cards(ctx, id)) assert.ok(s.payload.kind === 'routine' && s.payload.name.length <= 100)
  })
  await chat('careful', [['sent?', "Sent. I'll follow up on the rent."], ['and the deploy?', "Restarted. I'll check back on the deploy."], ['ok', "Sure, I'll follow up on the rent."]], 5, (ctx, id, told) => {
    assert.deepEqual(cards(ctx, id).map((s) => /rent|deploy/.exec(s.title)?.[0]).sort(), ['deploy', 'rent'])
    assert.match(told.join(), /^Not scheduled yet: .*already has a card.*on the rent/)
  })
})

test('Ask first: "in 2 hours" said again a little later is the same reminder, and the Bot hears its time; another wait is a new one', async () => {
  const bread = 'remind me in 2 hours to take the bread out'
  for (const [mins, wait] of [[3, 2], [58, 1]] as const) await chat('careful', [[bread, 'Done.'], ['thanks!', `You're welcome! I'll remind you in ${wait} hour${wait > 1 ? 's' : ''} to take the bread out.`]], mins, (ctx, id, told) => {
    assert.deepEqual([ctx.suggestions.list(id).length, ctx.scheduler.list(id).length], [0, 1], `${mins} minutes later`)
    assert.match(told.join(), /^Nothing new was scheduled: "Reminder: to take the bread out" is already set \(once, .*\)\. If you meant something else or another time, that is not scheduled\.$/)
  })
  for (const reply of ["Sure, I'll remind you in 3 hours to take the bread out.", "I'll remind you in 2 hours to feed the cat."]) await chat('careful', [[bread, 'Done.'], ['one more thing', reply]], 3, (ctx, id) => assert.equal(cards(ctx, id).length, 1, reply))
})
