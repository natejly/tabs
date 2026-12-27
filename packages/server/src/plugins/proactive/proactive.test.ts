import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proactivityOf } from '../../agents.js'
import { scheduleCheckin } from '../../feel.js'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import proactive, { onRoutine, sweep, type Watch } from './index.js'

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
    proactive.turnDone!(ctx, { agentId: main.id, sessionId: main.currentSessionId, source: 'user', text: "I'll check back when the PR lands", messageId: 'm3', messageText: 'ship the PR' })
    proactive.turnDone!(ctx, { agentId: main.id, sessionId: main.currentSessionId, source: 'user', text: "I'll check back when the PR lands", messageId: 'm4', messageText: 'ship the PR' })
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
    proactive.turnDone!(ctx, { agentId: main.id, sessionId: main.currentSessionId, source: 'user', text: 'All set, merged.', messageId: 'm1', messageText: 'run the changelog regularly' })
    proactive.turnDone!(ctx, { agentId: main.id, sessionId: main.currentSessionId, source: 'user', text: 'All set, merged.', messageId: 'm2', messageText: 'fix the login bug' })
    proactive.turnDone!(ctx, { agentId: main.id, sessionId: main.currentSessionId, source: 'user', text: 'All set, merged.', messageId: 'm3', messageText: 'write a file again' }) // a redo is not a schedule
    proactive.turnDone!(ctx, { agentId: main.id, sessionId: main.currentSessionId, source: 'user', text: 'All set, merged.', messageId: 'm4', messageText: 'do the same next time' })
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
    proactive.turnDone!(ctx, { agentId: main.id, sessionId: main.currentSessionId, source: 'user', text: reply, messageId: 'm1', messageText: 'read my email', sources: ['gmail'] })
    assert.equal(ctx.scheduler.list(main.id).length, 0)
    proactive.turnDone!(ctx, { agentId: main.id, sessionId: main.currentSessionId, source: 'user', text: reply, messageId: 'm2', messageText: 'read my email' })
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
    const say = (text: string, tools?: string[]) => proactive.turnDone!(ctx, { agentId: main.id, sessionId: main.currentSessionId, source: 'user', text, messageId: 'm1', messageText: 'any news on the visa?', ...(tools ? { tools } : {}) })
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
const say = (ctx: C, id: string, text: string) => proactive.turnDone!(ctx, { agentId: id, sessionId: ctx.agents.get(id)!.currentSessionId, source: 'user', text, messageId: 'm1', messageText: 'any news on the harbor?' })
const cards = (ctx: C, id: string) => ctx.suggestions.list(id, 'open')
/** All a notice about a promise may say. The Bot reads it a turn later, when the owner may have answered the card or set it another way: nothing here may stop being true. */
const NOTICE = new RegExp(`^(Saying it did not schedule it|No new card for this): .+?\\. (${[
  'The owner already had a card to accept or dismiss: [^.]+\\.', 'The owner got a card to accept or dismiss\\.', 'The owner (accepted|dismissed) one for it already, and may have changed, moved or removed it since\\.',
  'No card was made, because the owner had other follow-ups to answer first\\. If it is still not set, tell the owner, who may be counting on it\\.'].join('|')})( Set for that time when you said it: ".+?"\\.)? Look in routine_list before you say it is set or not\\.$`)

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
      assert.match(ctx.suggestions.pendingNotices(id).join(), /Saying it did not schedule it: /) // so it does not go on saying it is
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
    say(ctx, id, PROMISE)
    assert.equal(cards(ctx, id).length, 1)
    const again = ctx.suggestions.takeNotices(id)
    assert.match(again[1]!, /^Saying it did not schedule it: .*already had a card.*9:00\sAM/)
    for (const n of again) assert.match(n, NOTICE)
    const card = cards(ctx, id)[0]!
    ctx.suggestions.dismiss(card.id)
    say(ctx, id, PROMISE)
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 0], 'a no is not asked again')
    assert.match(ctx.suggestions.takeNotices(id).join(), /^No new card for this: .*dismissed one.*routine_list/)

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
    assert.deepEqual([ctx.suggestions.list(other).length, ctx.scheduler.list(other).length], [1, 1], 'already scheduled')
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

test('Ask first: a promise with no time keeps its card while it is good, and gets a new one once its time has passed', async () => {
  const now = Date.now
  for (const [reply, later] of [["I'll check back.", 24], ["I'll tell you once the build lands.", 24 * 7]] as const) { // later: hours until the Bot says it again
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
    assert.match(ctx.suggestions.takeNotices(id).join(), /^Saying it did not schedule it: .*The owner got a card/)
    assert.throws(() => suggest('Three'), /already have 2 open/) // the limit for the rest is what it was

    say(ctx, id, "I'll remind you tomorrow at 10am to call the school.")
    say(ctx, id, "I'll remind you tomorrow at 11am to call the office.") // a third promise nobody has answered
    assert.equal(timed().length, 2)
    const told = ctx.suggestions.takeNotices(id)
    assert.match(told[1]!, /^Saying it did not schedule it: I'll remind you tomorrow at 11am to call the office\. No card was made/)
    for (const n of told) assert.match(n, NOTICE)
    assert.equal(ctx.scheduler.list(id).length, 0)

    ctx.suggestions.dismiss(cards(ctx, id).find((s) => s.payload.kind === 'routine')!.id)
    say(ctx, id, "I'll remind you tomorrow at 9am to call the bank.") // a no is not asked again, but the Bot may not go on promising it
    assert.equal(timed().length, 1)
    assert.match(ctx.suggestions.takeNotices(id).join(), /^No new card for this: .*dismissed one.*routine_list/)
  } finally { cleanup() }
})

/** The real chat loop: what the owner wrote and what the Bot said, `mins` apart, from a Sunday noon so that every day name is ahead. */
async function chat(level: 'high' | 'careful' | 'balanced', turns: [owner: string, bot: string][], check: (ctx: C, id: string, told: string[]) => void | Promise<void>, mins = 3) {
  const now = Date.now, start = now(), day = new Date(start), noon = new Date(day.getFullYear(), day.getMonth(), day.getDate() - day.getDay() + 7, 12).getTime()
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
      for (const n of told) if (!n.startsWith('Scheduled a follow-up: ')) assert.match(n, NOTICE)
    }
    await check(ctx, id, told)
  } finally { Date.now = now; cleanup() }
}
const DENTIST = 'Remind me tomorrow at 9am to call the dentist'

// Each of these was once taken for the reminder that was already set, so the owner read a promise that nothing would keep.
const LOST: [set: string, owner: string, bot: string][] = [
  [DENTIST, 'the afternoon is better', "Sure. I'll remind you tomorrow at 3 p.m. to call the dentist."],
  [DENTIST, 'and the rent', "Sure! I'll remind you tomorrow at 9am to call the dentist. I'll also remind you to pay the rent."],
  [DENTIST, 'and the bank', "Sure. I'll remind you tomorrow at 9am to call U.S. Bank."],
  [DENTIST, 'my passport closes tomorrow', "Good to know. I'll remind you tomorrow at 9am."],
  ['Remind me tomorrow at 9am to pay the rent', 'make it January 5', "Sure. I'll remind you on January 5 at 9am to pay the rent."],
  ['Remind me tomorrow at 9am to pay the March 3 invoice', 'the other one too', "Right. I'll remind you tomorrow at 9am to pay the March 5 invoice."],
  ['Remind me on Monday at 9am to water the plants', 'wednesday and friday too', "Sure. I'll remind you Monday, Wednesday and Friday at 9am to water the plants."],
  ['Remind me in 2 hours to take the bread out', 'the parking runs out then', "I'll remind you in 2 hours."],
]
test('Ask first and Auto: a promise is never taken for a reminder that is already set', async () => {
  for (const level of ['careful', 'balanced'] as const) for (const [set, owner, bot] of LOST) {
    await chat(level, [[set, 'Ok.'], [owner, bot]], (ctx, id, told) => {
      const why = `${level}: ${bot}`, made = cards(ctx, id)
      assert.equal(ctx.scheduler.list(id).length, 1, `${why}: only the owner's own is set`)
      assert.equal(made.length, 1, why)
      assert.ok(made[0]!.payload.kind === 'routine' && made[0]!.payload.prompt.includes(`"${bot}"`), `${why}: the card has all of it`)
      assert.match(told.join(), /^Saying it did not schedule it: /, why)
    })
  }
})

test('Ask first: a card for a time that is taken says what is already set, to the owner and the Bot', async () => {
  // A polite repeat gets a card too: whether it is one is the owner's to say.
  await chat('careful', [[DENTIST, 'Ok.'], ['thanks!', "You're welcome! I'll remind you tomorrow at 9am."]], (ctx, id, told) => {
    const name = ctx.scheduler.list(id)[0]!.name
    assert.ok(cards(ctx, id)[0]!.reason.includes(`Already set for this time: "${name}". Add this only if it is something else.`), cards(ctx, id)[0]!.reason)
    assert.ok(told.join().includes(`Set for that time when you said it: "${name}". Look in routine_list before`), told.join())
  })
  await chat('careful', [[DENTIST, 'Ok.'], ['and the rent', "I'll remind you on Friday at 9am to pay the rent."]], (ctx, id, told) => assert.doesNotMatch(cards(ctx, id)[0]!.reason + told.join(), /already set|set for that time/i))
})

test('the same promise for another time is a new follow-up: scheduled where the Bot acts on its own, a card where it asks', async () => {
  const DEPLOY: [string, string][] = [['how is the deploy?', "It is running now. I'll check back in 1 hour on the deploy."], ['it broke, look at the log', "A bad config stopped it, so I fixed that and started it again. I'll check back in 1 hour on the deploy."]]
  const MOVED: [string, string][] = [['the rent is due soon', "Tomorrow at 9am I'll remind you to pay the rent."], ['wednesday is better', "Sure. Wednesday at 9am I'll remind you to pay the rent."]]
  for (const turns of [DEPLOY, MOVED]) for (const level of ['high', 'careful', 'balanced'] as const) {
    await chat(level, turns, (ctx, id) => {
      const at = level === 'high' ? ctx.scheduler.list(id).map((r) => (r.trigger.kind === 'once' ? r.trigger.at : 0)) : cards(ctx, id).map((s) => (s.payload.kind === 'routine' ? s.payload.at! : 0))
      assert.equal(new Set(at).size, 2, `${level}: ${turns[1]![1]}`)
      assert.equal(ctx.scheduler.list(id).length, level === 'high' ? 2 : 0)
    }, 40)
  }
})

test('two promises that share a minute, or a long opening, are two cards, and both can be accepted', async () => {
  const OPENING = 'Done, I added that to your list for the coming week and the one after it as well, and '
  const both = [`${OPENING}I'll remind you tomorrow at 9am to send Ann the signed lease so that the landlord can file it before the office closes.`, `${OPENING}I'll remind you tomorrow at 9am to send Ann the signed lease so that the landlord can file it before the holidays.`]
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id
    for (const line of both) say(ctx, id, line)
    const made = cards(ctx, id)
    assert.equal(made.length, 2)
    for (const [i, s] of made.entries()) {
      assert.match(s.title, /Follow up: I'll remind you tomorrow at 9am to send Ann/) // not the opening
      await ctx.suggestions.accept(s.id)
      const ask = () => ctx.tx.page(id).flatMap((e) => (e.body.kind === 'approval' && e.body.status === 'pending' ? [e.body] : []))[0]
      await waitFor(() => !!ask())
      ctx.approvals.resolve(ask()!.approvalId, 'allow-once')
      await waitFor(() => ctx.scheduler.list(id).length === i + 1)
    }
    const all = ctx.suggestions.list(id).length
    for (const line of both) say(ctx, id, line)
    assert.deepEqual([ctx.suggestions.list(id).length, ctx.scheduler.list(id).length], [all, 2], 'said again word for word: both are set')
  } finally { cleanup() }
})

test('Ask first: a card that was accepted, then denied, is not asked again, and the Bot is told to look', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id
    say(ctx, id, PROMISE)
    await ctx.suggestions.accept(cards(ctx, id)[0]!.id)
    await waitFor(() => ctx.tx.page(id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
    const ask = ctx.tx.page(id).flatMap((e) => (e.body.kind === 'approval' ? [e.body] : []))[0]!
    ctx.approvals.resolve(ask.approvalId, 'deny')
    await waitFor(() => ctx.suggestions.pendingNotices(id).some((n) => /was not created/.test(n)))
    ctx.suggestions.takeNotices(id)
    say(ctx, id, PROMISE)
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 0])
    assert.match(ctx.suggestions.takeNotices(id).join(), /^No new card for this: .*accepted one.*routine_list/)
  } finally { cleanup() }
})

test('Ask first: a follow-up the owner changed or moved is never called not set', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    for (const how of ['more words', 'three hours later'] as const) {
      const id = ctx.agents.create({ name: how }).id
      say(ctx, id, PROMISE)
      const card = cards(ctx, id)[0]!, p = card.payload as { name: string; prompt: string; at: number }
      // Edit first: the dialog makes the routine and dismisses the card.
      ctx.scheduler.create(id, { name: p.name, prompt: how === 'more words' ? `${p.prompt} The pilot is on channel 12.` : p.prompt, trigger: { kind: 'once', at: how === 'more words' ? p.at : p.at + 3 * 3_600_000 } }, { principal: 'owner' })
      ctx.suggestions.dismiss(card.id)
      // The notice from before the owner answered is read only now, so it may say how it was, not how it is.
      const before = ctx.suggestions.takeNotices(id)
      assert.equal(before.length, 1, how)
      assert.match(before[0]!, NOTICE, how)
      say(ctx, id, PROMISE)
      const told = ctx.suggestions.takeNotices(id)
      assert.match(told.join(), /^No new card for this: /, how)
      assert.match(told[0]!, NOTICE, how)
      assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 1], how)
    }
  } finally { cleanup() }
})

test('Ask first: the very same line on another day is a new promise, and the card for the first day stays', async () => {
  const line = "I'll remind you tomorrow at 9am to call the dentist."
  await chat('careful', [['the dentist closes early', line], ['the dentist again', line]], (ctx, id, told) => { // Sunday noon and Monday 8am
    const at = cards(ctx, id).map((s) => (s.payload as { at: number }).at).sort((a, b) => a - b)
    assert.equal(at.length, 2)
    assert.equal(at[1]! - at[0]!, 24 * 3_600_000)
    assert.match(told.join(), /^Saying it did not schedule it: .*The owner got a card/)
  }, 20 * 60)
})

test('Ask first: a paused or finished follow-up is not taken as set', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    for (const state of ['paused', 'done'] as const) {
      const id = ctx.agents.create({ name: state }).id
      say(ctx, id, PROMISE)
      const card = cards(ctx, id)[0]!, p = card.payload as { name: string; prompt: string; at: number }
      const r = ctx.scheduler.create(id, { name: p.name, prompt: p.prompt, trigger: { kind: 'once', at: p.at } }, { principal: 'owner' })
      ctx.scheduler.put({ ...r, state })
      ctx.suggestions.dismiss(card.id)
      ctx.suggestions.takeNotices(id)
      say(ctx, id, PROMISE)
      assert.match(ctx.suggestions.takeNotices(id).join(), /^No new card for this/, state) // not silence, which would mean it holds
      say(ctx, id, "I'll remind you tomorrow at 9am to pay the rent.")
      assert.doesNotMatch(cards(ctx, id)[0]!.reason, /Already set/, state)
    }
  } finally { cleanup() }
})

test('Ask first: a late card stays when no new one could be made for it', () => {
  const now = Date.now
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id
    say(ctx, id, "I'll check back.")
    const late = cards(ctx, id)[0]!
    Date.now = () => now() + 2 * 3_600_000
    say(ctx, id, "I'll check back in 5 days.")
    say(ctx, id, "I'll check back in 6 days.")
    ctx.suggestions.takeNotices(id)
    say(ctx, id, "I'll check back.")
    assert.match(ctx.suggestions.takeNotices(id).join(), /No card was made/)
    assert.equal(ctx.suggestions.get(late.id)!.status, 'open')
  } finally { Date.now = now; cleanup() }
})
